import json
import re
import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .. import llm, storage as store
from . import service, skills, delivery, drives


class Space(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    file_ids: list[str] = Field(default_factory=list, max_length=64)


class Switch(BaseModel):
    enabled: bool


def build_router(actor, registry, running):
    router = APIRouter(prefix="/api/harness")

    @router.get('/drives')
    def drive_list(user=Depends(actor)):
        try:return drives.choices(user['id'])
        except ValueError as e:raise HTTPException(422,str(e))

    @router.post('/exports')
    async def export_asset(body:drives.ExportRequest,user=Depends(actor)):
        try:return await drives.export(user['id'],body.file_id,body.destination)
        except ValueError as e:raise HTTPException(422,str(e))

    @router.get("/catalog")
    def catalog(user=Depends(actor)):
        spaces = store.many(
            "SELECT id,name,file_ids FROM harness_spaces WHERE owner=? ORDER BY name,id",
            (user["id"],),
        )
        for s in spaces:
            s["file_ids"] = json.loads(s["file_ids"])
        return {
            "skills": skills.catalog(user["id"]),
            "spaces": spaces,
            "tools": [
                {"id": t.tool_id, "name": t.name, "description": t.description}
                for t in registry.available_specs(user["role"])
            ],
        }

    @router.post("/resolve")
    async def resolve(body: service.RunInput, user=Depends(actor)):
        spec=delivery.request(user['id'],body.prompt,body.session_id)
        if spec:return {'skill':None,'reason':'delivery','file_action':True,'mode':spec['mode']}
        items = skills.catalog(user["id"])
        try:
            name, reason = skills.match(body.prompt, items)
        except ValueError as e:
            raise HTTPException(422, str(e))
        # A generic unscoped document question belongs to the existing RAG route.
        if (
            name == "material-review"
            and reason == "description"
            and not (body.file_ids or body.space_id)
        ):
            name, reason = None, None
        selectable = [
            s for s in items if s["source"] == "import" and s.get("implicit", True)
        ]
        if not name and body.mode == "live" and selectable:
            try:
                result, _ = await llm.completion(
                    [
                        {
                            "role": "system",
                            "content": '只按任务与技能描述的语义匹配，输出 JSON {"name":已登记名称或null}。无关或不确定时为 null。',
                        },
                        {
                            "role": "user",
                            "content": store.dumps(
                                {
                                    "任务": body.prompt,
                                    "技能": skills.prompt_catalog(
                                        selectable, body.prompt
                                    ),
                                }
                            ),
                        },
                    ],
                    json_mode=True,
                    max_tokens=80,
                    reasoning_effort="off",
                )
                choice = llm.json_content(result).get("name")
                if any(s["name"] == choice for s in selectable):
                    name, reason = choice, "model"
            except (llm.ModelUnavailable, ValueError, AttributeError):
                pass
        file_action = bool(
            body.file_ids
            and re.search("列出|清单|读取.{0,6}文件|文件.{0,4}内容", body.prompt)
        )
        return {"skill": name, "reason": reason, "file_action": file_action}

    @router.post("/skills", status_code=201)
    async def install(request: Request, filename: str, user=Depends(actor)):
        if filename != "SKILL.md" and not filename.lower().endswith(".zip"):
            raise HTTPException(422, "请选择 SKILL.md 或 ZIP")
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > skills.MAX_PACKAGE:
                raise HTTPException(413, "技能包过大")
            raw.extend(chunk)
        try:
            meta, body, resources = skills.unpack(bytes(raw), filename != "SKILL.md")
        except ValueError as e:
            raise HTTPException(422, str(e))
        with store.db() as db:
            db.execute(
                "INSERT INTO harness_skills VALUES(?,?,?,?,?) ON CONFLICT(owner,name) DO UPDATE SET "
                "description=excluded.description,body=excluded.body,resources=excluded.resources",
                (
                    user["id"],
                    meta["name"],
                    meta["description"],
                    body,
                    store.dumps(resources),
                ),
            )
            db.execute(
                "INSERT OR REPLACE INTO harness_skill_sources VALUES(?,?,?,?,?)",
                (
                    user["id"],
                    meta["name"],
                    "SKILL.md" if filename == "SKILL.md" else meta["name"] + ".zip",
                    bytes(raw),
                    int(meta["implicit"]),
                ),
            )
        return {**meta, "resources": sorted(resources)}

    @router.get("/skills/{name}")
    def detail(name: str, user=Depends(actor)):
        try:
            return skills.load(user["id"], name)
        except ValueError as e:
            raise HTTPException(404, str(e))

    @router.get("/skills/{name}/download")
    def original(name: str, user=Depends(actor)):
        row = store.one(
            "SELECT filename,source FROM harness_skill_sources WHERE name=? AND owner=?",
            (name, user["id"]),
        )
        if not row:
            raise HTTPException(404, "技能原包不存在")
        return Response(
            row["source"],
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": 'attachment; filename="' + row["filename"] + '"'
            },
        )

    @router.delete("/skills/{name}")
    def remove(name: str, user=Depends(actor)):
        with store.db() as db:
            for table in ("harness_skills", "harness_skill_sources"):
                db.execute(
                    f"DELETE FROM {table} WHERE owner=? AND name=?", (user["id"], name)
                )
        return {"ok": True}

    def save_space(owner, body, key=None):
        try:
            ids = service.valid_files(owner, body.file_ids)
        except ValueError as e:
            raise HTTPException(422, str(e))
        name = body.name.strip()
        if not name:
            raise HTTPException(422, "请输入空间名称")
        if key:
            with store.db() as db:
                if not db.execute(
                    "UPDATE harness_spaces SET name=?,file_ids=? WHERE owner=? AND id=?",
                    (name, store.dumps(ids), owner, key),
                ).rowcount:
                    raise HTTPException(404, "资料空间不存在")
        else:
            key = store.uid("space")
            store.execute(
                "INSERT INTO harness_spaces VALUES(?,?,?,?)",
                (key, owner, name, store.dumps(ids)),
            )
        return {"id": key, "name": name, "file_ids": ids}

    @router.post("/spaces", status_code=201)
    def create_space(body: Space, user=Depends(actor)):
        return save_space(user["id"], body)

    @router.put("/spaces/{key}")
    def update_space(key: str, body: Space, user=Depends(actor)):
        return save_space(user["id"], body, key)

    @router.post("/runs", status_code=202)
    async def run(body: service.RunInput, user=Depends(actor)):
        try:
            return service.submit(user["id"], body, registry, running)
        except ValueError as e:
            raise HTTPException(422, str(e))

    @router.get("/schedules")
    def schedules(user=Depends(actor)):
        rows = store.many(
            """SELECT s.id,s.minutes,s.next_due,s.enabled,s.last_error,s.last_task,s.payload,
                            t.status AS last_status,t.error AS task_error FROM harness_schedules s
                            LEFT JOIN tasks t ON t.id=s.last_task AND t.owner=s.owner WHERE s.owner=? ORDER BY s.next_due""",
            (user["id"],),
        )
        for row in rows:
            row["input"] = json.loads(row.pop("payload"))
        return rows

    @router.post("/schedules", status_code=201)
    def schedule(body: service.ScheduleInput, user=Depends(actor)):
        payload = service.RunInput.model_validate(body.model_dump(exclude={"minutes"}))
        try:
            service.prepare(user["id"], payload)
        except ValueError as e:
            raise HTTPException(422, str(e))
        key = store.uid("schedule")
        store.execute(
            "INSERT INTO harness_schedules VALUES(?,?,?,?,?,1,NULL,?,?,?)",
            (
                key,
                user["id"],
                payload.model_dump_json(),
                body.minutes,
                time.time() + 60 * body.minutes,
                "",
                llm.request_model.get(),
                llm.request_effort.get(),
            ),
        )
        return {"id": key}

    @router.patch("/schedules/{key}")
    def toggle(key: str, body: Switch, user=Depends(actor)):
        with store.db() as db:
            if not db.execute(
                "UPDATE harness_schedules SET enabled=?,next_due=?+60*minutes WHERE id=? AND owner=?",
                (int(body.enabled), time.time(), key, user["id"]),
            ).rowcount:
                raise HTTPException(404, "计划不存在")
        return {"ok": True}

    @router.delete("/schedules/{key}")
    def delete_schedule(key: str, user=Depends(actor)):
        store.execute(
            "DELETE FROM harness_schedules WHERE id=? AND owner=?", (key, user["id"])
        )
        return {"ok": True}

    return router

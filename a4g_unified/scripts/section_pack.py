"""Prepare a local snapshot for Import Data without touching the installation."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import tempfile

from import_sections import build


def pack(folder, domain, destination):
    if destination.exists():
        raise FileExistsError("请另选新文件名，保留原有断面")
    with contextlib.redirect_stdout(None):
        data = build(folder, domain)
    owners = {}
    for table in data["tables"]:
        if table["source"] == "identity":
            for row in table["records"]:
                owners.setdefault(row["id"], set()).add(table["family"])
    for table in data["tables"]:
        if table["source"] == "dynamic" and any(
            owners.get(row["id"]) != {table["family"]} for row in table["records"]
        ):
            raise ValueError("模型表与设备类型不一致，当前导入器仅支持同步机组件表")
    with tempfile.TemporaryDirectory(dir=destination.parent) as work:
        file = Path(work) / "sections.json"
        with file.open("w", encoding="utf-8") as stream:
            json.dump(data,stream,ensure_ascii=False,separators=(",",":"),allow_nan=False)
        file.chmod(0o600)
        os.link(file,destination)
    return len(data["sources"]),len(data["tables"])


def gui():
    import tkinter as tk
    from tkinter import filedialog, messagebox
    from concurrent.futures import ThreadPoolExecutor
    root = tk.Tk()
    root.title("A4G · 准备本机断面")
    root.geometry("580x340")
    root.resizable(False, False)
    tk.Label(root,text="将六份 Excel 与 Domain 编译成可导入断面",font=("",18,"bold")).pack(pady=(24,6))
    tk.Label(root,text="选择同一批次的原件，生成新文件。已安装的断面不会改变。").pack()
    paths = []
    for title,choose in [
        ("Excel 所在目录",lambda:filedialog.askdirectory(title="选择六份断面 Excel 共同所在的文件夹")),
        ("Domain 压缩包",lambda:filedialog.askopenfilename(filetypes=[("Domain","*.zip")])),
        ("输出文件",lambda:filedialog.asksaveasfilename(defaultextension=".json",initialfile="sections-new.json"))
    ]:
        row=tk.Frame(root)
        row.pack(fill="x",padx=20,pady=6)
        var=tk.StringVar()
        paths.append(var)
        tk.Button(row,text=title,width=15,command=lambda fn=choose,v=var:v.set(fn() or v.get())).pack(side="left")
        tk.Entry(row,textvariable=var,width=37).pack(fill="x",expand=True)
    progress=tk.StringVar(value="完成后，在三维浪潮或链路中选择「导入数据 → 载入完整断面」。")
    pool=ThreadPoolExecutor(max_workers=1)
    def start():
        if not all(p.get() for p in paths):
            progress.set("请先选择三项路径。")
            return
        action.config(state="disabled")
        progress.set("正在逐表读取和核对，请保持窗口打开…")
        result=pool.submit(pack,*(Path(p.get()) for p in paths))
        def poll():
            if not result.done():
                root.after(250,poll)
                return
            action.config(state="normal")
            try:
                files,sheets=result.result()
                progress.set(f"已生成 {files} 份来源、{sheets} 张表。回到 A4G 后选择「导入数据」。")
            except Exception as exc:
                progress.set("未生成新文件，请检查输入。")
                messagebox.showerror("准备失败",str(exc))
        poll()
    action=tk.Button(root,text="生成新断面",command=start)
    action.pack(pady=8)
    tk.Label(root,textvariable=progress).pack()
    root.mainloop()
    pool.shutdown()


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs",nargs="*",type=Path)
    args=parser.parse_args()
    if not args.inputs:
        gui()
    elif len(args.inputs)==3:
        print(pack(*args.inputs))
    else:
        parser.error("需要 Excel 目录、Domain ZIP 和一个新 JSON 路径")

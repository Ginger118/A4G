"""Deterministic routing and field predicates; neither invokes BOS RPCs."""
import math
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictFloat, StrictInt, StrictStr, model_validator

from . import repository

FieldKey = Annotated[str, Field(max_length=140, pattern=r'^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*){2,}$')]
Word = Annotated[str, Field(min_length=1, max_length=100)]
Scalar = StrictBool | StrictInt | StrictFloat | StrictStr
ScopePart = Annotated[str, Field(max_length=100)]
SCOPE_LABELS = {'project': '项目', 'scene': '场景', 'snapshot': '断面', 'device': '设备'}
DEVICE_TYPES = {'同步发电机':'syn','同步机':'syn','发电机':'syn','交流线路':'interplantACLine','母线':'bus','PQ负荷':'pqLoad'}
KEY_MENTION = re.compile(r'(?<![A-Za-z0-9_.])[A-Za-z][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+')
TARGET = re.compile(
    r'(?P<op>目标(?:值)?\s*(?:为|是|[:：=])|设置为|设为|调至|调到|调为|调整(?:为|到|至)|改变为|'
    r'改成|改为|达到|等于|不超过|不高于|不低于|不少于|至少|至多|小于等于|大于等于|低于|高于|小于|大于|<=|>=|≤|≥|=|<|>)'
    r'\s*(?P<value>.+)$', re.DOTALL,
)
NUMBER = re.compile(r'([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*([a-zA-Z%％°·/\u4e00-\u9fff.]*)')
ASK = re.compile(r'查询|查看|查一下|读一下|是多少|是什么值|当前值|当前.*状态|目前.*多少|什么状态')
ANALYSIS = re.compile(r'越限|超限|生成.{0,8}报告|线路.{0,10}分析|分析.{0,10}(?:线路|CSV)|分析任务|开始分析')
DRAFT = re.compile(r'拟定.{0,8}步骤|分析步骤|制定.{0,8}计划|任务草案|优化.{0,8}场景')
DOC = re.compile(r'知识库|根据.{0,10}(?:资料|文档|规范)|引用|在.{0,10}(?:资料|文档)中')
DEFINITION = re.compile(r'什么是|什么意思|是什么概念|解释.{0,15}含义|怎么定义|通俗.{0,15}解释')
RISKY_PREFIX = re.compile(r'不要|别把|不得|无需|不修改|不调整|不设置|禁止')


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True, allow_inf_nan=False)


class FieldSpec(Strict):
    key: FieldKey
    label: Word
    aliases: list[Word] = Field(default_factory=list, max_length=12)
    value_type: Literal['number','integer','text','boolean']
    unit: Annotated[str, Field(min_length=1, max_length=20)] | None = None
    requires_unit: bool = False
    states: dict[Word, Scalar] = Field(default_factory=dict, max_length=20)
    requires_state_map: bool = False
    description: Annotated[str, Field(max_length=500)] = ''

    @model_validator(mode='after')
    def valid_metadata(self):
        if (self.unit or self.requires_unit) and self.value_type not in ('number', 'integer'):
            raise ValueError('单位仅适用于数值字段')
        if any(not matches_type(self.value_type, v) for v in self.states.values()):
            raise ValueError('状态映射的值必须匹配字段类型')
        if len({k.casefold() for k in self.states}) != len(self.states):
            raise ValueError('状态别名不能重复')
        return self


class Scope(Strict):
    project: ScopePart = ''
    scene: ScopePart = ''
    snapshot: ScopePart = ''
    device: ScopePart = ''


class Observation(Scope):
    project: Word
    scene: Word
    snapshot: Word
    device: Word
    field_key: FieldKey
    value: Scalar
    unit: Annotated[str, Field(min_length=1, max_length=20)] | None = None


class Intake(Strict):
    text: Annotated[str, Field(min_length=1, max_length=6000)]
    scope: Scope = Field(default_factory=Scope)
    document_selected: bool = False
    session_id: Annotated[str, Field(max_length=100, pattern=r'^[a-zA-Z0-9_-]*$')] = ''


def matches_type(kind, value):
    if kind == 'structured':return False
    if kind == 'number':
        return type(value) in (int, float) and abs(value) <= 1e300 and math.isfinite(value)
    return type(value) is {'integer':int,'text':str,'boolean':bool}[kind] and (
        kind != 'integer' or -(2**53-1) <= value <= 2**53-1
    ) and (kind != 'text' or 0 < len(value) <= 500)


def validate_value(field, value, unit):
    if not matches_type(field['value_type'], value):
        raise ValueError('值与字段类型或支持范围不符')
    if field['requires_unit'] and not field['unit']:
        raise ValueError('这个 BOS 字段的单位尚未确认，请先维护字段')
    if (unit or '').casefold() != (field['unit'] or '').casefold():
        raise ValueError('请使用目录中登记的单位')
    states = field['states']
    if field['requires_state_map'] and not states:
        raise ValueError('这个 BOS 字段的状态枚举尚未确认，请先维护字段')
    if states and not any(value == entry for entry in states.values()):
        raise ValueError('目标状态或观测值不在已登记的状态映射中')
    return value


def scope_in_text(text, supplied):
    result, missing = dict(supplied), []
    for key, label in SCOPE_LABELS.items():
        marker = '(?:断面|快照)' if key == 'snapshot' else label
        inline = set(re.findall(rf'{marker}\s*[:：=]?\s*([A-Za-z0-9][A-Za-z0-9_.-]{{0,99}})', text))
        if len(inline) > 1 or (inline and result[key] and result[key] not in inline):
            missing.append(f'请明确唯一的{label}（输入和已选条件存在冲突）')
        elif inline:
            result[key] = inline.pop()
        if not result[key]:
            missing.append(f'请填写{label}')
    return result, missing


def named_fields(text, definitions):
    explicit = {m[0].casefold() for m in KEY_MENTION.finditer(text)}
    if explicit:
        by_key = {f['key'].casefold(): f for f in definitions}
        unknown = sorted(explicit - by_key.keys())
        return ([] if unknown else [by_key[key] for key in sorted(explicit)]), unknown
    types = {v for label, v in DEVICE_TYPES.items() if label.casefold() in text.casefold()}
    matches = []
    for f in definitions:
        if not f.get('intent_enabled',True):continue
        if types and f['key'].split('.', 1)[0] not in types:
            continue
        for label in [f['label'], *f['aliases']]:
            for m in re.finditer(re.escape(label), text, re.IGNORECASE):
                matches.append((m.start(), m.end(), f))
    found = {}
    longest_start, furthest_end = -1, -1
    for start, end, f in sorted(matches, key=lambda m: (m[0], -m[1])):
        if end < furthest_end or (end == furthest_end and start > longest_start):
            continue
        longest_start, furthest_end = start, end
        found[f['key']] = f
    return list(found.values()), []


def predicate(field, target):
    raw = target['value'].strip().rstrip('。！!？?；;').strip()
    nested = TARGET.match(raw) if target['op'].startswith('目标') else None
    if nested and not nested['op'].startswith('目标'):
        return predicate(field, nested)
    op = {
        '不超过':'lte','不高于':'lte','至多':'lte','小于等于':'lte','<=':'lte','≤':'lte',
        '不少于':'gte','不低于':'gte','至少':'gte','大于等于':'gte','>=':'gte','≥':'gte',
        '低于':'lt','小于':'lt','<':'lt','高于':'gt','大于':'gt','>':'gt',
    }.get(target['op'], 'eq')
    unit = None
    if field['value_type'] in ('number','integer') and not (field['states'] or field['requires_state_map']):
        match = NUMBER.fullmatch(raw)
        if not match or re.search(r'或|以及|并且|然后|分别|到|至', raw):
            raise ValueError('请给出一个明确的数值与单位')
        digits, unit = match.groups()
        unit = unit or None
        value = float(digits) if field['value_type']=='number' else int(digits)
    elif field['states'] or field['requires_state_map']:
        if op != 'eq' or raw not in field['states']:
            raise ValueError('请使用目录中已登记的状态名称或先补充状态映射')
        value = field['states'][raw]
        unit = field['unit']
    elif field['value_type']=='boolean':
        choices = {'true':True,'false':False,'是':True,'否':False}
        if op != 'eq' or raw.lower() not in choices:
            raise ValueError('请为布尔字段明确输入 true/false 或是/否')
        value = choices[raw.lower()]
    else:
        if op != 'eq' or re.search(r'[，,；;\n]|或者|以及|并且|然后', raw):
            raise ValueError('请提供一个单独的文本目标值')
        value = raw.strip('“”"')
    return {'operator':op,'value':validate_value(field,value,unit),'unit':field['unit']}


def resolve(owner, body):
    text = body.text
    # Keep scope assignment separators out of the field predicate.
    directive = re.sub(r'(项目|场景|断面|快照|设备)\s*=\s*(?=[A-Za-z0-9])', r'\1 ', text)
    scope, scope_missing = scope_in_text(text, body.scope.model_dump())
    definitions = repository.fields(owner)
    target = TARGET.search(directive)
    head = directive[:target.start()] if target else directive
    candidates, unknown = named_fields(head, definitions)
    bos = bool(re.search(r'(?<![a-zA-Z])BOS(?![a-zA-Z])|场景|断面|快照', text, re.IGNORECASE) or KEY_MENTION.search(text)
               or (candidates and scope['device']))
    if DOC.search(text) and not (bos and target):
        return {'route':'document_qa'}
    if DEFINITION.search(text) and not target:
        return {'route':'document_qa' if body.document_selected else 'chat'}
    if not bos:
        if DRAFT.search(text):
            return {'route':'document_qa'}
        if ANALYSIS.search(text):
            return {'route':'csv_analysis'}
        return {'route':'document_qa' if body.document_selected else 'chat'}

    route = 'bos_goal' if target or re.search(r'调整|修改|目标|设定|停运',text) else 'bos_query'
    result = {'route':route,'scope':scope,'execution_authorized':False,'field':None,'predicate':None,'observation':None}
    issues = list(scope_missing)
    if unknown:
        issues.append('字段目录未登记：' + '、'.join(unknown))
    elif len(candidates) != 1:
        choices = '、'.join(f['key'] for f in candidates[:5])
        issues.append(f'请明确一个字段：{choices}' if choices else '请提供字段键或已登记的字段别名')
    else:
        result['field'] = candidates[0]
        if route == 'bos_goal':
            if RISKY_PREFIX.search(text) or (target and ASK.search(head)):
                issues.append('请分开查询与目标，并明确这一轮的正向目标')
            elif not target:
                issues.append('请明确所需达到的目标值或状态')
            else:
                try:
                    result['predicate'] = predicate(candidates[0], target)
                except (ValueError, OverflowError) as exc:
                    issues.append(str(exc) if not isinstance(exc, OverflowError) else '目标值超出可表示范围')
    if issues:
        return {**result,'status':'needs_clarification','missing_fields':issues}
    if route == 'bos_goal':
        return {**result,'status':'target_parsed','missing_fields':[]}
    records = repository.observations(owner, candidates[0]['key'], scope)
    return {**result,'status':'observed' if records else 'no_observation','missing_fields':[],
            'observation': records[0] if records else None}

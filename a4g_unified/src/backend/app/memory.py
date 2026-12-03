"""Persist all messages, select complete recent turns under a conservative byte budget."""
import re
from langchain_core.messages import trim_messages
from . import scoped_memory
from .config import settings
from .llm import model_name

CHAT_SYSTEM='你是序流电力知识与辅助分析助手，也能回答一般问题。用清晰自然的中文回答，保留会话上下文。只引用本轮实际取得的资料，不编造来源、网页查询或业务执行结果。需要检索用户文档时提示使用资料问答。'

def chat_system():
    return (CHAT_SYSTEM + f' 本轮实际配置的底层文本模型 ID 为 {model_name()}。'
            '用户问你是谁、底层模型或切换结果时，请明确给出这个模型 ID。历史消息中提到的型号仅属于当时的轮次。')

def estimate(messages):
    return sum(len(m.content.encode('utf-8'))+8 for m in messages)

def select_context(owner,session,question,use_scoped=True):
    from .sessions import unified_turns
    rows=unified_turns(owner,session)[-200:]
    pairs=[]
    for question_turn,answer_turn in scoped_memory.completed_pairs(rows):
        # Keep conversation text only; never add source documents or tool payloads.
        for turn in (question_turn,answer_turn):
            content=turn['content']
            if turn.get('kind') not in (None,'chat'):
                content=content[:1500]
            pairs.append({'role':turn['role'],'content':content})
    reserve=len(chat_system().encode())+len(question.encode())+16
    budget=max(0,settings.chat_context_budget-reserve)
    scoped=scoped_memory.context_message(owner,session,question) if use_scoped else None
    scoped_bytes=len(scoped['content'].encode())+8 if scoped else 0
    if scoped_bytes>budget//3:
        scoped=None
        scoped_bytes=0
    budget-=scoped_bytes
    def recent(limit):
        return trim_messages(pairs,max_tokens=limit,token_counter=estimate,strategy='last',start_on='human',end_on='ai',allow_partial=False)
    selected=recent(budget)
    excerpt=''
    if len(selected)<len(pairs) and budget>=700:
        # Reserve at most one fifth for verbatim user constraints from dropped, complete turns.
        allowance=min(1400,budget//5)
        recent_only=recent(budget-allowance)
        older=pairs[:len(pairs)-len(recent_only):2]
        label='较早完整轮次中的用户原话（可能已被后续更正）'
        snippets=[]
        for message in reversed(older):
            for line in re.split(r'[。！？\n]+',message['content']):
                if re.search(r'目标|约束|要求|场景|断面|项目|设备|限值|[A-Za-z]+\d+|\d+[%％]',line):
                    candidate=line.strip()[:140]
                    if candidate and candidate not in snippets and len((label+'\n'+'\n'.join(snippets+[candidate])+'\n\n').encode())<=allowance:
                        snippets.append(candidate)
        if snippets and recent_only:
            excerpt=label+'\n'+'\n'.join(reversed(snippets))+'\n\n'
            selected=recent_only
    history=[{'role':'user' if m.type=='human' else 'assistant','content':m.content} for m in selected]
    if excerpt:history[0]['content']=excerpt+history[0]['content']
    if scoped:
        history.insert(0,scoped)
    meta={'strategy':'complete_turns_with_constraint_excerpts','budget_units':settings.chat_context_budget,
          'unit':'UTF-8 bytes + message overhead; not provider tokens','candidate_messages':len(pairs),
          'selected_messages':len(selected),'dropped_messages':len(pairs)-len(selected),'history_fetch_limit':200,
          'excerpt_bytes':len(excerpt.encode()),'scoped_memory_bytes':scoped_bytes,'estimated_input_units':reserve+scoped_bytes+estimate(selected)+len(excerpt.encode())}
    return history,meta

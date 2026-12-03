import json
import httpx
from .config import settings

from contextvars import ContextVar

request_model = ContextVar('request_model', default=None)
request_effort = ContextVar('request_effort', default='off')

def model_name():
    return request_model.get() or settings.model

def thinking_options(effort=None):
    if effort is None:
        effort = request_effort.get()
    if effort == 'off':
        return {'thinking': {'type':'disabled'}}
    return {'thinking': {'type':'enabled'}, 'reasoning_effort': effort}

class ModelUnavailable(Exception):
    pass

class ModelOutputTruncated(ModelUnavailable):
    pass


async def completion(messages, tools=None, json_mode=False, vision=False, max_tokens=2600, reasoning_effort=None):
    if not settings.live:
        raise ModelUnavailable('未配置真实模型。请设置 AGENT_API_KEY，或切换本地规则演示。')
    if not vision:
        return await langchain_completion(messages,tools,json_mode,max_tokens,reasoning_effort)
    body = {'model': settings.vision_model if vision else settings.model,
            'messages': messages, 'max_tokens': max_tokens, 'temperature': 0.2}
    if 'deepseek.com' in settings.api_base:
        body['thinking'] = {'type': 'disabled'}
    if tools:
        body['tools'] = tools
        body['parallel_tool_calls'] = False
    if json_mode:
        body['response_format'] = {'type': 'json_object'}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(100, connect=15), follow_redirects=False) as client:
            response = await client.post(settings.api_base + '/chat/completions',
                headers={'Authorization': 'Bearer ' + settings.api_key}, json=body)
        if response.status_code != 200:
            # Never expose provider response bodies: they may echo inputs or credentials.
            raise ModelUnavailable(f'模型服务返回 HTTP {response.status_code}，请检查服务配置与额度。')
        payload = response.json()
        return payload['choices'][0]['message'], payload.get('usage', {})
    except (httpx.TimeoutException, httpx.NetworkError) as exc:
        raise ModelUnavailable('模型连接超时或网络不可达。请稍后重试。') from exc
    except (KeyError, ValueError) as exc:
        raise ModelUnavailable('模型返回格式不符合接口约定。') from exc

def provider_error(status):
    reason={401:'密钥未通过验证',402:'账户余额不足',403:'模型访问受限',429:'请求频率或配额受限'}.get(status)
    return f'模型服务 HTTP {status} · '+(reason or ('上游暂时不可用' if status>=500 else '请核对模型与请求参数'))

def json_content(message):
    content = (message.get('content') or '').strip()
    if content.startswith('```'):
        content = content.split('\n',1)[1].rsplit('```',1)[0]
    return json.loads(content)

async def langchain_completion(messages, tools=None, json_mode=False, max_tokens=2600, reasoning_effort=None):
    """Real LangChain invocation, behind the existing replaceable model boundary."""
    from langchain_deepseek import ChatDeepSeek
    import openai
    try:
        model=ChatDeepSeek(model=model_name(),api_key=settings.api_key,api_base=settings.api_base,
                          temperature=0.2,max_tokens=max_tokens,timeout=150,max_retries=2,
                          extra_body=thinking_options(reasoning_effort))
        runnable=model.bind_tools(tools,parallel_tool_calls=False) if tools else model
        if json_mode:runnable=runnable.bind(response_format={'type':'json_object'})
        result=await runnable.ainvoke(messages)
        if result.response_metadata.get('finish_reason') == 'length':
            raise ModelOutputTruncated('模型达到输出长度上限，未生成完整结果。')
        content=result.content if isinstance(result.content,str) else ''.join(p.get('text','') for p in result.content if isinstance(p,dict))
        message={'role':'assistant','content':content}
        if result.tool_calls:
            message['tool_calls']=[{'id':c['id'],'type':'function','function':{'name':c['name'],'arguments':json.dumps(c['args'],ensure_ascii=False)}} for c in result.tool_calls]
        reasoning=result.additional_kwargs.get('reasoning_content')
        if reasoning is not None:message['reasoning_content']=reasoning
        usage=result.response_metadata.get('token_usage') or {}
        if not usage and result.usage_metadata:
            u=result.usage_metadata
            usage={'prompt_tokens':u['input_tokens'],'completion_tokens':u['output_tokens'],'total_tokens':u['total_tokens']}
        return message,usage
    except ImportError as exc:
        if 'socks' not in str(exc).lower():raise
        raise ModelUnavailable('当前 SOCKS 代理需要为 A4G Python 环境安装 httpx[socks]。') from exc
    except openai.LengthFinishReasonError as exc:
        raise ModelOutputTruncated('模型达到输出长度上限，未生成完整结果。') from exc
    except openai.APIStatusError as exc:
        raise ModelUnavailable(provider_error(exc.status_code)) from exc
    except (openai.APIConnectionError,openai.APITimeoutError) as exc:
        raise ModelUnavailable('模型连接超时或网络不可达。请稍后重试。') from exc
    except (KeyError,ValueError,TypeError) as exc:
        raise ModelUnavailable('LangChain 模型返回格式不符合接口约定。') from exc


async def stream_completion(messages, max_tokens=2600):
    """Yield visible content directly from ChatDeepSeek.astream, never reasoning."""
    if not settings.live:raise ModelUnavailable('未配置真实模型，请使用明确标记的规则演示')
    from langchain_deepseek import ChatDeepSeek
    from contextlib import aclosing
    import openai
    try:
        model=ChatDeepSeek(model=model_name(),api_key=settings.api_key,api_base=settings.api_base,
            temperature=0.2,max_tokens=max_tokens,timeout=150,max_retries=2,
            extra_body=thinking_options())
        async with aclosing(model.astream(messages)) as chunks:
            async for chunk in chunks:
                text=chunk.content if isinstance(chunk.content,str) else ''.join(p.get('text','') for p in chunk.content if isinstance(p,dict) and p.get('type')=='text')
                if text:yield text
    except ImportError as exc:
        if 'socks' not in str(exc).lower():raise
        raise ModelUnavailable('当前 SOCKS 代理需要为 A4G Python 环境安装 httpx[socks]。') from exc
    except openai.APIStatusError as exc:
        raise ModelUnavailable(provider_error(exc.status_code)) from exc
    except (openai.APIConnectionError,openai.APITimeoutError) as exc:
        raise ModelUnavailable('模型连接超时或网络不可达。请稍后重试。') from exc

"""Second-stage passage scoring. Neural weights are loaded only from a local directory."""
from functools import lru_cache
from pathlib import Path
import os
import re

CANDIDATES = 20
MAX_PASSAGES = 5
FIELD = re.compile(r'[a-z][a-z0-9]*(?:[._][a-z0-9]+)+')
WORDS = re.compile(r'[a-z0-9_]+|[\u3400-\u9fff]+')
FILLER = re.compile(r'根据资料|依据文档|请问|是什么|为什么|如何|怎样|怎么|哪些|什么|刚才那份文档|请给出')


def terms(text):
    result = set()
    for word in WORDS.findall(text.lower()):
        if word.isascii() or len(word) == 1:
            result.add(word)
        else:
            result.update(word[i:i+2] for i in range(len(word)-1))
    return result


@lru_cache(maxsize=1)
def cross_encoder(directory):
    try:
        import torch
        from transformers import AutoModelForSequenceClassification, AutoTokenizer
        path = Path(directory).expanduser().resolve(strict=True)
        tokenizer = AutoTokenizer.from_pretrained(path, local_files_only=True)
        model = AutoModelForSequenceClassification.from_pretrained(path, local_files_only=True).eval()
        if model.config.num_labels != 1:
            raise ValueError('需要单输出相关性模型')
    except (ImportError, OSError, ValueError) as exc:
        raise ValueError('本地重排模型加载失败，请检查 BGE 权重目录、torch 和 transformers') from exc
    return torch, tokenizer, model


def ranking_method():
    return 'BGE 本地交叉编码器' if os.environ.get('AGENT_RERANK_MODEL_DIR') else '本地词项覆盖与向量重排'


def select(query, hits, limit, semantic):
    if not hits:
        return []
    directory = os.environ.get('AGENT_RERANK_MODEL_DIR')
    passages = [h['document']+'\n'+h['text'] for h in hits]
    if directory:
        torch, tokenizer, model = cross_encoder(directory)
        scores = []
        with torch.inference_mode():
            for i in range(0, len(hits), 4):
                batch = passages[i:i+4]
                inputs = tokenizer([query]*len(batch), batch, truncation=True, padding=True,
                                   max_length=512, return_tensors='pt')
                scores.extend(model(**inputs).logits.flatten().sigmoid().tolist())
        cutoff = .5
    else:
        needles = terms(FILLER.sub(' ', query))
        fields = set(FIELD.findall(query.lower()))
        scores = []
        for hit, passage in zip(hits, passages):
            overlap = len(needles & terms(passage)) / max(1, len(needles))
            similarity = max(0, hit['score'])
            strength = .65*overlap + .35*similarity
            if semantic:
                strength = max(strength, similarity*.75)
            if fields and fields <= set(FIELD.findall(passage.lower())):
                strength = max(strength, .9)
            scores.append(strength)
        cutoff = max(.17 if not semantic else .30, max(scores)*.58)
    ranked = [{**hit, 'rerank_score': round(score, 4)} for hit,score in zip(hits,scores) if score >= cutoff]
    ranked.sort(key=lambda h: h['rerank_score'], reverse=True)
    return ranked[:min(limit, MAX_PASSAGES)]

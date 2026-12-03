"""Post-process source annotations separately from the original answer and quotations."""
import re
from difflib import SequenceMatcher

def annotate(question, answer, hits):
    enriched = []
    for i,hit in enumerate(hits,1):
        text = hit['text']
        excerpts = [s for s in answer.splitlines() if f'[{i}]' in s]
        terms = set()
        for line in [question,*excerpts]:
            for block in SequenceMatcher(None, line[:4000], text[:2500], autojunk=False).get_matching_blocks():
                phrase=line[block.a:block.a+block.size].strip(' ，。；、\n：:[]')
                if 2<=len(phrase) and any(c.isalnum() for c in phrase):
                    terms.add(phrase[:80])
        enriched.append({**hit,'highlights':sorted(terms,key=lambda s:(-len(s),s))[:8]})
    return enriched

def claims(answer):
    # Keep source numbers with the statement, including "[1]" after a full stop.
    pieces = re.findall(r'[^。！？!?\n]+(?:[。！？!?]+(?:[ \t]*\[\d+\])*)?',answer)
    headers={'检索原文：','本地规则演示，未调用模型。'}
    return [p.strip() for p in pieces if p.strip() not in headers and any(c.isalnum() for c in p)]


def emphasize_citations(answer, count):
    """Mark valid reference numbers in prose. Keep fenced and inline code intact."""
    pieces=re.split(r'(```[\s\S]*?(?:```|$)|`[^`\n]+`)',answer)
    pattern=re.compile(r'(?<!\*)\[(\d{1,3})\](?![(*])')
    def mark(match):
        return '**'+match[0]+'**' if 1<=int(match[1])<=count else match[0]
    return ''.join(piece if i%2 else pattern.sub(mark,piece) for i,piece in enumerate(pieces))

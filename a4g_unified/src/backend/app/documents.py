"""DAY4/7 text-PDF ingestion, page provenance and private original storage.
Scanned pages are rejected explicitly; OCR/vision require separate verification.
"""
import base64, hashlib, io, os, tempfile
from . import storage as store, rag
from .config import settings

class OriginalStore:
    def __init__(self):
        self.backend=settings.object_backend
    def put(self,owner,digest,raw,suffix='.pdf',content_type='application/pdf'):
        key=owner+'/'+digest+suffix
        if self.backend=='minio':
            client=self.client()
            if not client.bucket_exists(settings.minio_bucket):client.make_bucket(settings.minio_bucket)
            client.put_object(settings.minio_bucket,key,io.BytesIO(raw),len(raw),content_type=content_type)
        else:
            path=settings.runtime/'originals'/key
            path.parent.mkdir(parents=True,exist_ok=True)
            # Concurrent uploads with the same digest cannot expose a partial file.
            partial=None
            try:
                with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
                    partial=out.name
                    out.write(raw)
                os.replace(partial,path)
            finally:
                if partial and os.path.exists(partial): os.unlink(partial)
        return key
    def get(self,key):
        if self.backend=='minio':
            response=self.client().get_object(settings.minio_bucket,key)
            try:return response.read()
            finally:response.close();response.release_conn()
        return (settings.runtime/'originals'/key).read_bytes()
    def client(self):
        from minio import Minio
        import os
        return Minio(settings.minio_endpoint,access_key=os.environ.get('AGENT_MINIO_ACCESS_KEY'),secret_key=os.environ.get('AGENT_MINIO_SECRET_KEY'),secure=settings.minio_secure)

def archive_attachment(owner, name, raw):
    digest = hashlib.sha256(raw).hexdigest()
    originals = OriginalStore()
    key = originals.put(owner, digest, raw, suffix='.bin', content_type='application/octet-stream')
    # Retrying the same named file returns the same asset; a changed file gets a new ID.
    identity = hashlib.sha256((owner + '\0' + name + '\0' + digest).encode('utf-8')).hexdigest()
    asset_id = 'att_' + identity
    metadata = {'size_bytes': len(raw), 'sha256': digest, 'original_sha256': digest,
                'processing_status': 'archived_only', 'original_key': key, 'object_backend': originals.backend}
    store.execute('INSERT INTO assets(id,owner,name,kind,content,metadata,created) VALUES(?,?,?,?,?,?,?) '
                  'ON CONFLICT(id) DO NOTHING',
                  (asset_id, owner, name, 'attachment', '', store.dumps(metadata), store.now()))
    return store.public_asset(store.get_asset(asset_id, owner))


def read_original(asset):
    originals = OriginalStore()
    originals.backend = asset['metadata'].get('object_backend', 'local')
    return originals.get(asset['metadata']['original_key'])


def ingest_pdf(owner,name,encoded):
    import pymupdf
    try:raw=base64.b64decode(encoded,validate=True)
    except ValueError:raise ValueError('PDF 编码无效')
    if not raw or len(raw)>10_000_000 or not raw.startswith(b'%PDF-'):raise ValueError('请上传 10MB 内的 PDF')
    digest=hashlib.sha256(raw).hexdigest()
    miner=os.environ.get("AGENT_MINERU_KIT","").strip()
    method="mineru-markdown" if miner else "pymupdf-text"
    existing=store.many("SELECT * FROM assets WHERE owner=? AND kind='knowledge'",(owner,))
    for row in existing:
        a=store.public_asset(row)
        if a['metadata'].get('original_sha256')==digest and a['metadata'].get('extraction_method')==method and a['metadata'].get('index_status','ready')=='ready':return a
    try:
        with pymupdf.open(stream=raw,filetype='pdf') as doc:
            if doc.is_encrypted:raise ValueError('暂不支持加密 PDF')
            if not 1<=len(doc)<=100:raise ValueError('PDF 需为 1-100 页')
            pages=[]
            page_count=len(doc)
            for i,page in enumerate(doc if not miner else []):
                text=page.get_text(sort=True).strip()
                if not text:raise ValueError(f'第 {i+1} 页没有可提取文字，可能是扫描页；本版未启用 OCR，请上传文字型 PDF 或先校对转写')
                pages.append(text)
            if sum(map(len,pages))>2_000_000:raise ValueError('PDF 提取文本过长')
    except ValueError:raise
    except Exception as exc:raise ValueError('PDF 无法解析，请检查文件') from exc
    chunks=[];full='';offset=0
    for page_no,text in enumerate(pages,1):
        if full:full+='\n\n';offset+=2
        for part in rag.splitter.create_documents([text]):
            chunks.append({'id':len(chunks)+1,'text':part.page_content,'offset':offset+part.metadata['start_index'],'page':page_no,'extraction_method':'pymupdf-text'})
        full+=text;offset+=len(text)
    if miner:
        from .markdown_chunks import split_markdown
        full=mineru_markdown(raw,miner)
        chunks=[{**chunk,'extraction_method':method} for chunk in split_markdown(full,rag.splitter)]
    original_store=OriginalStore()
    try:key=original_store.put(owner,digest,raw)
    except Exception as exc:raise ValueError('原文件保存失败，请检查对象存储配置') from exc
    a=rag.publish_knowledge(owner,name,full,{'chunks':chunks,'chunk_count':len(chunks),'chunk_size':rag.CHUNK_SIZE,'overlap':rag.OVERLAP,'splitter':'RecursiveCharacterTextSplitter','vector_store':rag.vector_store_label(),'original_sha256':digest,'doc_version':digest,'pages':page_count,'extraction_method':method,'original_key':key,'object_backend':original_store.backend})
    return store.public_asset(a)


def pdf_markdown(asset):
    if asset['metadata'].get('extraction_method')=='mineru-markdown':
        return asset['content']
    import pymupdf
    with pymupdf.open(stream=read_original(asset),filetype='pdf') as doc:
        return '\n\n'.join(f'## 第 {i+1} 页\n\n{page.get_text(sort=True).strip()}' for i,page in enumerate(doc))


def mineru_markdown(raw, executable):
    import subprocess
    from pathlib import Path
    with tempfile.TemporaryDirectory(prefix='a4g-pdf-') as tmp:
        pdf=Path(tmp)/'input.pdf'
        md=Path(tmp)/'result.md'
        pdf.write_bytes(raw)
        try:
            subprocess.run([executable,'parse',str(pdf),'-o',str(md),'--tier','standard'],
                           cwd=tmp,check=True,timeout=240,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            if not md.is_file() or md.stat().st_size>8_000_000:raise ValueError('转换结果缺失或过大')
            text=md.read_text(encoding='utf-8').strip()
            if not text or len(text)>2_000_000:raise ValueError('转换文本为空或过长')
            return text
        except (OSError,subprocess.SubprocessError,ValueError) as exc:
            raise ValueError('MinerU 本地转换未完成，请核对程序、模型文件和资源后重试') from exc

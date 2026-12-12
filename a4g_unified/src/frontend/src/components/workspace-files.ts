export type WorkspaceFile = {
  id: string;
  name: string;
  kind: string;
  metadata: Record<string, unknown>;
};
export type UploadProgress = {
  phase: 'preparing' | 'uploading' | 'confirming';
  percent: number | null;
};
type ProgressListener = (progress: UploadProgress) => void;
type UploadResult = {asset: WorkspaceFile; notice?: string};

const rawLimit = 10_000_000;
const textLimit = 2_000_000;

class UploadError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function postFile(url: string, body: File | string, progress?: ProgressListener, signal?: AbortSignal): Promise<WorkspaceFile> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const cleanup = () => signal?.removeEventListener('abort', abort);
    request.open('POST', '/api' + url);
    request.setRequestHeader('Content-Type', typeof body === 'string' ? 'application/json' : 'application/octet-stream');
    request.responseType = 'json';
    request.upload.onprogress = event => {
      const percent = event.lengthComputable && event.total > 0 ? Math.floor(event.loaded * 100 / event.total) : null;
      progress?.({phase: percent === 100 ? 'confirming' : 'uploading', percent});
    };
    request.upload.onload = () => progress?.({phase:'confirming', percent:100});
    request.onload = () => {
      cleanup();
      const result = request.response;
      if (request.status >= 200 && request.status < 300 && result?.id && result?.kind) resolve(result);
      else reject(new UploadError(request.status, typeof result?.detail === 'string' ? result.detail : '上传未确认（HTTP '+ request.status +'）'));
    };
    request.onerror = () => {cleanup(); reject(new Error('连接中断，请重试'));};
    request.onabort = () => {cleanup(); reject(new DOMException('上传已取消','AbortError'));};
    signal?.addEventListener('abort', abort, {once:true});
    progress?.({phase:'uploading',percent:null});
    request.send(body);
  });
}

function pdfBase64(file: File): Promise<string> {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('无法读取文件'));
    reader.readAsDataURL(file);
  });
}

export async function uploadWorkspaceFile(file: File, onProgress?: ProgressListener, signal?: AbortSignal, options: {knowledgeOnly?: boolean} = {}): Promise<UploadResult> {
  signal?.throwIfAborted();
  if (file.size > rawLimit) throw new Error('单个文件最大 10 MB');
  const extension = file.name.toLowerCase().split('.').pop();
  const isText = extension === 'md' || extension === 'txt';
  const isTable = extension === 'csv' && !options.knowledgeOnly;
  const original = () => postFile('/assets/attachments?name='+encodeURIComponent(file.name), file, onProgress, signal);
  onProgress?.({phase:'preparing',percent:null});
  if (extension !== 'pdf' && !isText && !isTable) return {asset:await original(),notice:'原件已归档，内容未解析'};
  if (extension !== 'pdf' && file.size > textLimit) return {asset:await original(),notice:'超过文本解析大小，已保存原件'};
  try {
    if (extension === 'pdf') {
      const content_base64 = await pdfBase64(file);
      return {asset: await postFile('/documents/pdf', JSON.stringify({name:file.name,content_base64}), onProgress, signal)};
    }
    const content = await file.text();
    return {asset:await postFile('/assets', JSON.stringify({name:file.name,kind:isTable?'dataset':'knowledge',content}), onProgress, signal)};
  } catch (error) {
    if (!(error instanceof UploadError) || ![400,413,415,422].includes(error.status)) throw error;
    const asset = await original();
    return {asset,notice:'已保存原件。解析提示：'+error.message};
  }
}

export function assetCaption(file: WorkspaceFile) {
  switch(file.kind){
    case 'dataset': return 'CSV 数据';
    case 'knowledge': return '知识文档';
    case 'report': return '报告';
    default: return '原件 · 未解析';
  }
}

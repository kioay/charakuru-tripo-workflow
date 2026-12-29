// Keep only a Studio task page. Download links, account tokens and query strings are transient.
export function studioPage(value){
 if(typeof value!=='string'||value.length>1024)return null;
 let url;
 try{url=new URL(value);}catch{return null;}
 if(url.origin!=='https://studio.tripo3d.ai'||url.username||url.password)return null;
 const path=url.pathname.replace(/\/+$/,'');
 if(!/^\/(?:[a-z]{2}(?:-[a-zA-Z]{2})?\/)?(?:3d-model|model|task|workspace\/(?:model|task|generate|editor))\/[\w-]+$/.test(path))return null;
 return url.origin+path;
}

export function studioRecord(info){
 if(!info)return;
 const record={};
 if(info.url){
  record.url=studioPage(info.url);
  if(!record.url)throw Error('请使用 Tripo Studio 的模型或任务详情页。');
 }
 if(info.remaining!=null){
  if(info.remaining!=='unlimited'&&(!Number.isSafeInteger(info.remaining)||info.remaining<0))throw Error('免费重试次数无效。');
  record.remaining=info.remaining;
 }
 if(info.retryOf!=null){
  if(!info.retryOf||info.credits!==0)throw Error('仅接受确认消耗 0 积分的免费重试。');
  record.retryOf=info.retryOf;
  record.credits=0;
 }
 return {...record,checkedAt:new Date().toISOString()};
}

import { clean, term, validate, type Scores, type Packet } from "./model.ts";

const utf8 = (s:string) => new TextEncoder().encode(s);
const b64 = (b:Uint8Array) => btoa(String.fromCharCode(...b));
const bytes = (s:string) => Uint8Array.from(atob(s), c=>c.charCodeAt(0));
export async function digest(value:string) {
  return b64(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(value))));
}

// Neither the lookup address nor the request contains the AES key or the roster fields.
async function credentials(id:string,name:string) {
  const normalized=clean(name);
  if(!/^\d{10}$/.test(id.trim()) || !normalized || normalized.length>80) throw Error("identity");
  const source=await crypto.subtle.importKey("raw",utf8(JSON.stringify([id.trim(),normalized])),
    "PBKDF2",false,["deriveBits"]);
  const secret=await crypto.subtle.deriveBits({
    name:"PBKDF2",hash:"SHA-256",iterations:310000,salt:utf8("digital-education/guest/v1/"+term)
  },source,256);
  const address=await digest("lookup/"+b64(new Uint8Array(secret)));
  const key=await crypto.subtle.importKey("raw",secret,"AES-GCM",false,["encrypt","decrypt"]);
  return {address,key};
}

export async function prepareReport(id:string,name:string,s:Scores) {
  const {key,address}=await credentials(id,name);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const {attendance,absenceDates,assignment,finalExam,status}=validate(s);
  const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:utf8(address)},key,
    utf8(JSON.stringify({attendance,absenceDates,assignment,finalExam,status})));
  return {address,iv:b64(iv),data:b64(new Uint8Array(data))};
}

export async function requestGuest(path:"lookup"|"publish",body:string) {
  const response=await fetch("/api/grades/"+path,{
    method:"POST",headers:{"Content-Type":"application/json"},body,cache:"no-store",
    credentials:"omit",referrerPolicy:"same-origin",redirect:"error",signal:AbortSignal.timeout(15000)
  });
  if(!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    throw Error(response.status===429?"limit":response.status===404?"identity":"unavailable");
  }
  return response.json();
}

export async function lookupGuest(id:string,name:string) {
  const {key,address}=await credentials(id,name);
  const packet:Packet=await requestGuest("lookup",JSON.stringify({address}));
  const data=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes(packet.iv),additionalData:utf8(address)},
    key,bytes(packet.data));
  return validate(JSON.parse(new TextDecoder().decode(data)));
}

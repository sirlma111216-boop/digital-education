export const term = "2026-2";
export type Scores = { attendance: number; absenceDates?: string[]; assignment: number | null; finalExam: number | null; status: string };
type Attendance = Pick<Scores,"attendance"|"absenceDates">;

export function validAbsences({attendance,absenceDates}:Attendance) {
  return Array.isArray(absenceDates) && attendance===Math.max(0,50-3*absenceDates.length) &&
    absenceDates.every((day,i) => {
      if (typeof day!=="string" || !/^2026-\d{2}-\d{2}$/.test(day) || (i>0 && day<=absenceDates[i-1])) return false;
      const date = new Date(day+"T00:00:00Z");
      return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day);
    });
}

export function absenceLabel(record:Attendance) {
  if (record.attendance===50) return "—";
  if (!validAbsences(record)) return "결석일 확인 중";
  return record.absenceDates!.map(day=>Number(day.slice(5,7))+"월 "+Number(day.slice(8))+"일").join(", ");
}
export type Packet = { iv: string; data: string };
export function clean(value:string) {
  return value.normalize("NFKC").replace(/\s+/gu,"").toLowerCase();
}
export function validate(s: Scores) {
  const ok=(n:unknown,max:number)=>typeof n==="number" && Number.isFinite(n) && n>=0 && n<=max;
  if (!ok(s.attendance,50) || (s.absenceDates!==undefined && !validAbsences(s)) ||
      !(s.assignment===null || ok(s.assignment,20)) ||
      !(s.finalExam===null || ok(s.finalExam,30)) ||
      !["미제출","제출","미확인","기록 누락"].includes(s.status)) throw Error("score");
  return s;
}
export function display(s:Scores) {
  const a=s.status==="미제출" ? "미제출" : s.assignment===null ? "채점 중" : s.assignment+"점 / 20점";
  const f=s.finalExam===null ? "미응시" : s.finalExam+"점 / 30점";
  const t=s.assignment===null || s.finalExam===null ? "미산출" :
    Number((s.attendance+s.assignment+s.finalExam).toFixed(6))+"점 / 100점";
  return [s.attendance+"점 / 50점",a,f,t];
}
// Firestore isolates each UID. Also bind the student's packet to the verified login and typed roster values.
const encode=(text:string)=>new TextEncoder().encode(text);
const bytes=(value:string)=>Uint8Array.from(atob(value),ch=>ch.charCodeAt(0));
const base64=(data:Uint8Array)=>btoa(String.fromCharCode(...data));
async function key(uid:string,email:string,id:string,name:string,iv:Uint8Array<ArrayBuffer>) {
  if(!uid || !email || !/^\d{10}$/.test(id.trim()) || !clean(name)) throw Error("identity");
  const material=await crypto.subtle.importKey("raw",encode(JSON.stringify([id.trim(),clean(name)])),"PBKDF2",false,["deriveKey"]);
  const salt=encode(JSON.stringify([term,uid,email.toLowerCase(),base64(iv)]));
  return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:210000,hash:"SHA-256"},material,
    {name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
export async function seal(uid:string,email:string,id:string,name:string,s:Scores):Promise<Packet>{
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const k=await key(uid,email,id,name,iv);
  const data=await crypto.subtle.encrypt({name:"AES-GCM",iv},k,encode(JSON.stringify(validate(s))));
  return {iv:base64(iv),data:base64(new Uint8Array(data))};
}
export async function unseal(uid:string,email:string,id:string,name:string,packet:Packet):Promise<Scores>{
  const iv=bytes(packet.iv);
  const k=await key(uid,email,id,name,iv);
  const data=await crypto.subtle.decrypt({name:"AES-GCM",iv},k,bytes(packet.data));
  return validate(JSON.parse(new TextDecoder().decode(data)));
}

import { useEffect, useState } from "react";
import { collection, deleteField, doc, getDocsFromServer, query, runTransaction, where, getDocFromServer } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useAuth } from "@/hooks/useAuth";
import GradeManager from "./GradeManager";
import type { Row } from "./ledger";
import { clean, seal } from "./model";
import { digest, prepareReport, requestGuest } from "./guest";

type Account = { uid:string; email:string; name:string; number:string };
type State = { revision:number; rows:Row[]; guest?:boolean };
export type Online = { initial:Row[]; guest:boolean; candidates:(r:Row)=>Account[];
  publish:(rows:Row[],guest:boolean)=>Promise<boolean> };

export default function PortalManager(){
  const {user} = useAuth();
  return user ? <Connected key={user.uid} uid={user.uid}/> : null;
}
function Connected({uid}:{uid:string}) {
  const [online,setOnline]=useState<Online>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let active=true;
    async function connect(){
      const owner=doc(db,"profiles",uid);
      const me=(await getDocFromServer(owner)).data();
      if (me?.role!=="instructor" || me.blocked!==false || auth.currentUser?.uid!==uid) throw Error();
      let state:State=me.gradeBook2026_2??{revision:0,rows:[]};
      const list=await getDocsFromServer(query(collection(db,"profiles"),where("role","==","student")));
      const accounts:Account[]=list.docs.flatMap(d=>{
        const p=d.data();
        return !p.blocked && typeof p.email==="string" && p.email && typeof p.displayName==="string" && typeof p.studentNumber==="string"
          ? [{uid:d.id,email:p.email,name:p.displayName,number:p.studentNumber}]:[];
      });
      const candidates=(r:Row)=>accounts.filter(p=>p.number.trim()===r.id && clean(p.name)===clean(r.name));
      async function publish(rows:Row[],guest:boolean) {
        if(rows.length!==65 || new Set(rows.map(r=>r.id)).size!==65 || auth.currentUser?.uid!==uid) throw Error();
        const bound=rows.filter(r=>r.owner);
        if(new Set(bound.map(r=>r.owner)).size!==bound.length) throw Error();
        const expected=state.revision;
        const before=new Map(state.rows.map(r=>[r.id,r]));
        const changed=bound.filter(r=>{
          const old=before.get(r.id);
          return !old || old.owner!==r.owner || old.assignment!==r.assignment || old.final_exam!==r.final_exam ||
            old.attendance!==r.attendance || old.status!==r.status || old.name!==r.name ||
            JSON.stringify(old.absenceDates)!==JSON.stringify(r.absenceDates);
        });
        const packets=await Promise.all(changed.map(async r=>{
          const account=candidates(r).find(a=>a.uid===r.owner);
          if(!account) throw Error();
          const packet=await seal(account.uid,account.email,r.id,r.name,{
            attendance:r.attendance,absenceDates:r.absenceDates,assignment:r.assignment===""?null:Number(r.assignment),
            finalExam:r.final_exam===""?null:Number(r.final_exam),status:r.status
          });
          return {account,packet};
        }));
        const revoked=state.rows.filter(r=>r.owner && !bound.some(next=>next.owner===r.owner));
        const sync=guest || state.guest===true;
        const batch=guest ? await Promise.all(rows.map(r=>prepareReport(r.id,r.name,{
          attendance:r.attendance,absenceDates:r.absenceDates,status:r.status,
          assignment:r.assignment===""?null:Number(r.assignment),
          finalExam:r.final_exam===""?null:Number(r.final_exam)
        }))) : [];
        const body=JSON.stringify(batch);
        const approval=await digest(body);
        const next={revision:expected+1,rows,guest};
        await runTransaction(db,async tx=>{
          const profile=(await tx.get(owner)).data();
          if(auth.currentUser?.uid!==uid || profile?.role!=="instructor" || profile.blocked!==false ||
            (profile.gradeBook2026_2?.revision??0)!==expected) throw Error();
          const checks=await Promise.all(packets.map(({account})=>tx.get(doc(db,"profiles",account.uid))));
          checks.forEach((snap,i)=>{
            const p=snap.data(), account=packets[i].account;
            if(!p || p.role!=="student" || p.blocked!==false || p.email!==account.email ||
              p.studentNumber!==account.number || p.displayName!==account.name) throw Error();
          });
          for(const r of revoked) tx.update(doc(db,"profiles",r.owner!),{gradeReport2026_2:deleteField()});
          for(const {account,packet} of packets) tx.update(doc(db,"profiles",account.uid),{gradeReport2026_2:packet});
          tx.update(owner,{gradeBook2026_2:next});
          if(sync) tx.set(doc(db,"courseSettings","guestGrades2026_2"),{digest:approval});
        });
        state=next;
        if(!sync) return true;
        try { return (await requestGuest("publish",body)).count===batch.length; }
        catch { return false; }
      }
      if(active) setOnline({initial:state.rows,guest:!!state.guest,candidates,publish});
    }
    void connect().catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[uid]);
  return online ? <GradeManager online={online}/> :
    <p className="section">{failed?"교수자 권한 또는 서버 연결을 확인한 후 새로고침해 주세요.":"성적대장을 확인하고 있습니다…"}</p>;
}

import { useEffect, useRef, useState, type FormEvent } from "react";
import { doc, getDocFromServer, onSnapshot } from "firebase/firestore";
import { Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { db, auth } from "@/lib/firebase";
import { useLessonDialogOpen } from "@/features/lesson/LessonAnnouncer";
import { absenceLabel, clean, display, unseal, validate, type Scores } from "./model";
import type { Row } from "./ledger";
import "./grades.css";

export default function GradePopup() {
  const { configured, loading, user, profile, blocked } = useAuth();
  const otherDialog = useLessonDialogOpen();
  if (!configured || loading || blocked || otherDialog || !user?.emailVerified ||
      profile?.id !== user.uid || !["student","instructor"].includes(profile.role)) return null;
  return <Lookup key={user.uid+":"+profile.role} uid={user.uid} role={profile.role} />;
}

type Viewer = { uid:string; role:"student"|"instructor" };

function Lookup({uid,role}:Viewer) {
  const [open, setOpen] = useState(true);
  return open
    ? <GradeDialog uid={uid} role={role} close={() => setOpen(false)} />
    : <button className="btn btn-primary grade-reopen" onClick={() => setOpen(true)}>세부 성적 확인</button>;
}

function GradeDialog({ uid, role, close }: Viewer & {close: () => void}) {
  const instructor = role === "instructor";
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [scores, setScores] = useState<Scores | null>(null);
  const [studentLabel,setStudentLabel] = useState("");

  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    const onHide = () => { if (document.hidden) close(); };
    const timeout = window.setTimeout(close, 180000);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", close);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", close);
    };
  }, [close]);

  useEffect(() => {
    if (!scores) return;
    return onSnapshot(doc(db,"profiles",uid), snap=>{
      const current=snap.data();
      if (!current || current.blocked!==false || current.role!==role ||
          !(instructor ? current.gradeBook2026_2 : current.gradeReport2026_2)) close();
    }, close);
  },[uid,scores,close,role,instructor]);

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || auth.currentUser?.uid !== uid) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(false);
    try {
      const snapshot = await getDocFromServer(doc(db, "profiles", uid));
      const current = snapshot.data();
      if (current?.blocked !== false || current.role !== role || snapshot.metadata.hasPendingWrites ||
          auth.currentUser?.uid !== uid || !auth.currentUser.emailVerified) throw Error();
      const number=String(data.get("number")).trim(), name=String(data.get("name"));
      if (instructor) {
        // Only the signed-in instructor's own saved roster is used for preview.
        const rows: Row[] = current.gradeBook2026_2?.rows ?? [];
        const matches=rows.filter(r=>r.id===number && clean(r.name)===clean(name));
        if (matches.length!==1) throw Error();
        const r=matches[0];
        const result=validate({attendance:r.attendance,absenceDates:r.absenceDates,status:r.status,
          assignment:r.assignment===""?null:Number(r.assignment),finalExam:r.final_exam===""?null:Number(r.final_exam)});
        setStudentLabel(r.name+" · "+r.section);
        setScores(result);
        return;
      }
      if (!current.gradeReport2026_2 || !auth.currentUser.email || auth.currentUser.email !== current.email) throw Error();
      const result = await unseal(uid,auth.currentUser.email,number,name,current.gradeReport2026_2);
      if (auth.currentUser?.uid !== uid || snapshot.metadata.hasPendingWrites) throw Error();
      setScores(result);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog className="grade-dialog" ref={ref} aria-labelledby="grade-title" onCancel={close}>
      <div className="grade-heading">
        <span>디지털 교육　2026학년도 2학기</span>
        <button type="button" onClick={close} aria-label="성적 창 닫기">닫기</button>
      </div>
      <h2 id="grade-title" className="display-sm">세부 성적 확인</h2>
      {scores ? (
        <div aria-live="polite" className="stack">
          {instructor && <strong>{studentLabel}</strong>}
          <dl>
            {display(scores).map((v,i)=><div key={i}>
              <dt>{["출결 성적","과제 성적","기말고사 성적","총점"][i]}</dt>
              <dd>{v}</dd>
              {i===0 && scores.attendance<50 && <small className="grade-absences">
                <strong>결석일</strong> {absenceLabel(scores)}
                {scores.absenceDates && <span>결석 {scores.absenceDates.length}회 · {50-scores.attendance}점 감점</span>}
              </small>}
            </div>)}
          </dl>
          <p className="muted">공용 기기에서는 확인 후 로그아웃해 주세요.</p>
          {instructor ? <button className="btn btn-primary" onClick={()=>{setScores(null);setStudentLabel("");}}>다른 학생 조회</button>
            : <button className="btn btn-primary" onClick={close}>확인 완료</button>}
        </div>
      ) : (
        <form onSubmit={check} className="stack" autoComplete="off">
          <p>{instructor ? "교수자용 미리보기입니다. 학생의 학번과 이름을 입력하면 저장된 성적을 확인할 수 있습니다." : "수업에 등록한 본인 계정으로만 조회할 수 있습니다."}</p>
          <label className="field">학번
            <input className="input" name="number" inputMode="numeric" pattern="[0-9]{10}" maxLength={10}
              placeholder="학번 10자리" required autoComplete="off" />
          </label>
          <label className="field">이름
            <input className="input" name="name" maxLength={80} placeholder="출석부에 등록된 이름" required autoComplete="off" />
          </label>
          {error && <p role="alert">{instructor ? "저장된 성적대장에서 학생을 확인할 수 없습니다. 학번과 이름을 확인해 주세요." : "학번과 이름을 확인해 주세요. 정보가 맞다면 교수자에게 로그인 계정 연결을 요청해 주세요."}</p>}
          <button className="btn btn-primary" disabled={busy}>{busy ? "확인 중…" : instructor ? "학생 성적 미리보기" : "내 성적 확인"}</button>
        </form>
      )}
      {instructor && <Link to="/teacher/grades" className="btn btn-secondary grade-management" onClick={close}>전체 성적 관리</Link>}
    </dialog>
  );
}

import { useEffect, useRef, useState } from "react";
import { fields, mergeAbsenceDates, readBook, statuses, total, valid, writeBook, type Book, type Field, type Row } from "./ledger";
import { absenceLabel, validAbsences } from "./model";
import type { Online } from "./PortalManager";
import "./manager.css";

export default function GradeManager({online}:{online?:Online}) {
  const picker = useRef<HTMLInputElement>(null);
  const [book,setBook] = useState<Book|undefined>(()=>online?.initial.length?{rows:online.initial,data:new Uint8Array()}:undefined);
  const [rows,setRows] = useState<Row[]>(online?.initial??[]);
  const [section,setSection] = useState("");
  const [filter,setFilter] = useState("");
  const [search,setSearch] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [guest,setGuest]=useState(!!online?.guest);
  const [savedGuest,setSavedGuest]=useState(!!online?.guest);
  const dirty = book && (guest!==savedGuest || rows.some((r,i)=>r.owner!==book.rows[i].owner ||
    JSON.stringify(r.absenceDates)!==JSON.stringify(book.rows[i].absenceDates) || fields.some(k=>r[k]!==book.rows[i][k])));
  const invalid = rows.filter(r=>!valid(r.assignment,20)||!valid(r.final_exam,30));
  useEffect(()=>{
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ""; }
    function guard(e: MouseEvent) {
      if (e.target instanceof Element && e.target.closest("a[href]") && !confirm("저장하지 않은 수정 사항을 버리고 이동할까요?")) {
        e.preventDefault(); e.stopPropagation();
      }
    }
    window.addEventListener("beforeunload",warn);
    document.addEventListener("click",guard,true);
    return ()=>{ window.removeEventListener("beforeunload",warn); document.removeEventListener("click",guard,true); };
  },[dirty]);

  function reset() { setSection(""); setSearch(""); setFilter(""); }
  function close() {
    if (dirty && !confirm("수정한 내용을 저장하지 않고 닫을까요?")) return;
    reset(); setRows([]); setBook(undefined); setMessage("");
  }
  async function load(file: File) {
    setBusy(true); setMessage("");
    try {
      if (file.size > 10*1024*1024) throw Error();
      const b = await readBook(new Uint8Array(await file.arrayBuffer()));
      if (book && online) {
        const updated=mergeAbsenceDates(rows,b.rows);
        setRows(updated);
        setMessage("결석일 "+updated.reduce((n,r)=>n+r.absent,0)+"건을 확인했습니다. 기존 성적과 연결 계정은 유지됩니다. 서버에 저장해 주세요.");
      } else {
        setBook(b); setRows(b.rows);
      }
    } catch { setMessage(book ? "명단 또는 출결이 일치하지 않습니다. 기존 기록을 유지했습니다." :
      "파일을 열 수 없습니다. 2026년 2학기 디지털교육 성적대장(버전 3)을 선택하세요."); }
    finally { setBusy(false); }
  }
  function edit(id:string,field:Field|"owner",value:string) {
    setRows(prev=>prev.map(r=>r.id===id?{...r,[field]:value}:r)); setMessage("");
  }
  function markPresent(row:Row,day:string) {
    if (!online || busy || !validAbsences(row) || !row.absenceDates?.includes(day) ||
        row.absent!==row.absenceDates.length) return;
    const absenceDates=row.absenceDates.filter(d=>d!==day);
    const absent=absenceDates.length, attendance=Math.max(0,50-3*absent);
    if (!confirm(row.section+" · "+row.name+" ("+row.id+")\n"+day+" 결석을 출석으로 정정할까요?\n출결 "+row.attendance+"점 → "+attendance+"점")) return;
    setRows(prev=>prev.map(r=>r===row ? {...r,absenceDates,absent,attendance,
      ...(day==="2026-12-14" && r.dec14==="결석" ? {dec14:"출석"} : {})} : r));
    setMessage("출석으로 정정했습니다. 확인 후 서버에 저장해 주세요.");
  }
  function absenceCell(row:Row) {
    const saved=book?.rows.find(r=>r.id===row.id);
    const canEdit=online && validAbsences(row) && row.absent===row.absenceDates?.length && row.absent>0;
    const labels=absenceLabel(row).split(", ");
    return <td className="gm-dates">
      {canEdit ? row.absenceDates!.map((day,i)=><button type="button" key={day} disabled={busy}
        aria-label={row.name+" "+labels[i]+" 출석으로 정정"} title="출석으로 정정"
        style={{padding:"2px 4px",margin:"1px",color:"#18594e"}}
        onClick={()=>markPresent(row,day)}>{labels[i]}</button>) : absenceLabel(row)}
      {row.attendance<50 && <small>{50-row.attendance}점 감점</small>}
      {online && saved && saved.absent!==row.absent && <button type="button" disabled={busy}
        onClick={()=>{
          setRows(prev=>prev.map(r=>r!==row ? r : {...r,absenceDates:saved.absenceDates,
            absent:saved.absent,attendance:saved.attendance,...(saved.dec14!==undefined ? {dec14:saved.dec14} : {})}));
          setMessage("");
        }}>출결 되돌리기</button>}
    </td>;
  }
  async function publish() {
    if (!book || !online || invalid.length) return;
    const n=rows.filter(r=>r.owner).length;
    const notice=guest ? "학번과 이름을 모두 아는 사람은 로그인 없이 해당 성적을 확인할 수 있습니다. 65명의 결과를 개인별로 암호화해 Cloudflare에 반영합니다." :
      "로그인 없는 성적 조회를 중지합니다.";
    if (!confirm("교수자 대장에 저장하고 연결 계정 "+n+"명에게 반영합니다.\n"+notice+"\n저장할까요?")) return;
    setBusy(true);
    try {
      const synced=await online.publish(rows,guest);
      setBook({data:new Uint8Array(),rows});
      setSavedGuest(guest);
      setMessage(!synced ? "교수자 대장 저장 완료 · 비로그인 조회 중지됨. 조회 서버 반영에 실패했습니다. 다시 저장해 주세요." :
        "서버 저장 완료 · "+(guest?"비로그인 조회 65명":"비로그인 조회 중지")+" · 계정 연결 "+n+"명");
    } catch { setMessage("저장되지 않았습니다. 수강생 계정 변경이나 다른 창의 저장 여부를 확인하고 새로고침해 주세요."); }
    finally {setBusy(false);}
  }
  async function save() {
    if (!book || invalid.length) return;
    setBusy(true);
    try {
      const b = await writeBook(book,rows);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([new Uint8Array(b.data)],{type:"application/octet-stream"}));
      link.download = "디지털교육_2026_2학기_성적대장_"+Date.now()+".sqlite3";
      link.click(); setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      setBook(b); setRows(b.rows); setMessage("새 사본의 다운로드를 요청했습니다. 저장된 파일을 확인하고 다음에는 최신 사본을 열어 주세요.");
    } catch { setMessage("사본을 만들지 못했습니다. 원본은 그대로 유지됩니다."); }
    finally { setBusy(false); }
  }
  const group = rows.filter(r=>!section||r.section===section);
  const missing = group.filter(r=>r.status==="미제출").length;
  const visible = group.filter(r=>(!filter || (filter==="제출완료" && ["제출","기록 누락"].includes(r.status)) || r.status===filter || (filter==="미응시" && !r.final_exam) ||
    (filter==="결석 있음" && r.attendance<50) || (filter==="점수 오류" && invalid.includes(r))) &&
    (r.name+r.id+r.major).toLowerCase().replace(/\s/g,"").includes(search.toLowerCase().replace(/\s/g,"")));
  function score(r:Row,k:"assignment"|"final_exam",label:string,max:number) {
    return <input aria-label={r.name+" "+label} inputMode="decimal" autoComplete="off" placeholder={k==="final_exam"?"미응시":r.status==="미제출"?"미제출":"—"} value={r[k]}
      disabled={busy} aria-invalid={!valid(r[k],max)} onChange={e=>edit(r.id,k,e.target.value.trim())}/>;
  }
  return <div className="gm">
    <header><div><small>디지털교육　 /　 2026학년도 2학기</small><h1>성적 관리</h1></div>
      <span className="gm-lock">교수자 전용 · {online?"온라인 성적 관리":"로컬 작업"}</span></header>
    <p>출결 50점에서 결석마다 3점씩 차감하며 공결과 미기재는 제외합니다. 과제 20점과 기말 30점까지 입력하면 총점이 표시됩니다.</p>
    <input hidden type="file" accept=".sqlite3,.db,.sqlite" ref={picker}
      onChange={e=>{const f=e.target.files?.[0]; e.target.value=""; if(f) void load(f);}}/>
    {!book ? <section className="gm-start">
      <div aria-hidden="true">50　+　20　+　30</div>
      <h2>교수자용 성적대장을 열어 주세요</h2>
      <p>개인 PC에 보관한 .sqlite3 파일을 선택하세요.<br/>{online?"불러온 뒤 본인 계정을 확인하고 서버에 저장해 주세요.":"이 화면은 성적을 서버에 전송하거나 학생에게 공개하지 않습니다."}</p>
      <button className="primary" disabled={busy} onClick={()=>picker.current?.click()}>{busy?"확인 중…":"성적대장 열기"}</button>
    </section> : <>
      <nav aria-label="분반 선택">{["",...new Set(rows.map(r=>r.section))].map(s=>
        <button key={s} aria-pressed={section===s} onClick={()=>setSection(s)}>{s||"전체 분반"}</button>)}</nav>
      <div className="gm-stats">{[
        ["수강생",group.length,""],["과제 제출",group.filter(r=>["제출","기록 누락"].includes(r.status)).length,"제출완료"],
        ["미제출",missing,"미제출"],["미응시",group.filter(r=>!r.final_exam).length,"미응시"]
      ].map(([name,count,f])=><button key={name} onClick={()=>{setSearch(""); setFilter(String(f));}}
        className={f==="미제출"?"warn":""}><span>{name}</span><strong>{count}<small>명</small></strong></button>)}</div>
      <div className="gm-bar">
        <input type="search" autoComplete="off" placeholder="이름 · 학번 · 전공 검색" aria-label="수강생 검색" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="조회 조건" value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="">전체 상태</option><option value="제출완료">과제 제출 전체</option>{[...statuses,"결석 있음","미응시","점수 오류"].map(s=><option key={s}>{s}</option>)}</select>
        <span>{visible.length}명 표시</span>
        {online && rows.some(r=>r.attendance<50 && !validAbsences(r)) &&
          <button disabled={busy} onClick={()=>picker.current?.click()}>결석일 불러오기</button>}
        {online?<button className="gm-right primary" onClick={()=>void publish()} disabled={busy||!!invalid.length}>서버 저장 · 조회 반영</button>:
          <button className="gm-right" disabled={busy} onClick={close}>닫기</button>}
        {!online&&<button className="primary" disabled={busy||!!invalid.length} onClick={()=>void save()}>새 사본 저장</button>}
      </div>
      {online && <p className="gm-tip"><label><input type="checkbox" checked={guest} disabled={busy}
        onChange={e=>{setGuest(e.target.checked);setMessage("");}}/> <strong>로그인 없이 성적 조회 허용</strong></label>　학번과 이름을 모두 알면 해당 학생의 성적을 확인할 수 있습니다. 체크 상태는 서버 저장 시 반영됩니다.</p>}
      {online && <p className="gm-tip"><strong>계정 연결 {rows.filter(r=>r.owner).length} / 65명</strong>　비로그인 조회에는 계정 연결이 필요 없습니다. 계정 연결 시 본인 이메일인지 확인하세요.</p>}
      {online && <p className="gm-tip">결석일을 누르면 해당 날짜를 출석으로 정정할 수 있습니다. 서버에 저장하기 전까지 학생별로 출결을 되돌릴 수 있습니다.</p>}
      <p className="gm-tip">과제 기록이나 사진 누락은 18점입니다. 미제출은 빈칸으로 두었습니다. 제출 상태와 점수는 따로 수정할 수 있습니다.</p>
      {invalid.length ? <button className="warn" onClick={()=>{reset();setFilter("점수 오류");}}>범위를 벗어난 점수 {invalid.length}건 확인하기</button>
        : dirty ? <b>수정한 내용이 있습니다. 닫기 전에 저장하세요.</b>:null}
    </>}
    <div role="status">{message}</div>
    {book && <div className="gm-scroll"><table><thead><tr>
      {["분반","이름 / 학번",...(online?["본인 계정 확인"]:[]),"12/14 월","결석","결석일","공결","미기재","출결 / 50","과제 상태","과제 / 20","기말 / 30","총점 / 100"].map(t=><th scope="col" key={t}>{t}</th>)}
    </tr></thead><tbody>{visible.map(r=><tr key={r.id}>
      <td>{r.section}</td><th scope="row" title={r.major}>{r.name}<small>{r.id}</small></th>
      {online && <td><select aria-label={r.name+" 계정 연결"} value={r.owner||""} disabled={busy}
        onChange={e=>edit(r.id,"owner",e.target.value)}>
        <option value="">{online.candidates(r).length?"연결 안 함":"일치 계정 없음"}</option>
        {r.owner && !online.candidates(r).some(a=>a.uid===r.owner) && <option value={r.owner}>계정 재확인 필요</option>}
        {online.candidates(r).map(a=><option key={a.uid} value={a.uid}>{a.email}</option>)}</select></td>}
      <td>{r.dec14}</td><td>{r.absent}</td>
      {absenceCell(r)}
      <td>{r.excused}</td><td>{r.unknown}</td><td>{r.attendance}</td>
      <td><select title={r.note} aria-label={r.name+" 제출 상태"} value={r.status} disabled={busy}
        className={r.status==="미제출"?"warn":""} onChange={e=>edit(r.id,"status",e.target.value)}>
        {statuses.map(s=><option key={s}>{s}</option>)}</select></td>
      <td>{score(r,"assignment","과제",20)}</td><td>{score(r,"final_exam","기말",30)}</td>
      <td><strong>{total(r)??"—"}</strong></td>
    </tr>)}</tbody></table>{!visible.length&&<p>조건에 맞는 학생이 없습니다. <button onClick={reset}>전체 보기</button></p>}</div>}
  </div>;
}

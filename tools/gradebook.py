"""Private offline gradebook. Does not contact Firebase, including on import."""
import argparse
import csv
import hashlib
import json
import math
import re
import sqlite3
import unicodedata
from pathlib import Path

TERM = "2026-2"
EXPECTED = {"EDU2114-S00":24, "EDGE7734-02":30, "EDGE7734-03":11}
FIELDS = {"출결점수":"attendance","과제점수":"assignment","기말점수":"final_exam","확인된구글이메일":"verified_email"}
BASE = Path(__file__).resolve().parents[1]

def private(path):
    path = Path(path).resolve()
    if path.is_relative_to(BASE):
        raise ValueError("개인정보 파일은 포털 저장소 밖에 두세요.")
    return path

def clean(name):
    return ''.join(unicodedata.normalize("NFKC", name).split()).lower()

def report_key(uid, student_id, name):
    message = json.dumps([TERM, uid, student_id, clean(name)], ensure_ascii=False, separators=(',',':'))
    return hashlib.sha256(message.encode()).hexdigest()

def require(value, msg):
    if not value:
        raise ValueError(msg)

def connect(path, readonly=False):
    path = private(path)
    db = sqlite3.connect(path.as_uri()+("?mode=ro" if readonly else "?mode=rw"),uri=True)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    counts = dict(db.execute("SELECT section_id,count(*) FROM enrollments GROUP BY section_id").fetchall())
    require(counts==EXPECTED and db.execute("SELECT count(*) FROM sections WHERE academic_year=2026 AND semester=2 AND course_name='디지털교육'").fetchone()[0]==3, "대상 학기와 수강생 수를 확인하세요.")
    return db

def prepare(db):
    db.executescript("""
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS grades(
      section_id TEXT NOT NULL, student_id TEXT NOT NULL UNIQUE,
      attendance REAL CHECK(attendance>=0), assignment REAL CHECK(assignment>=0),
      final_exam REAL CHECK(final_exam BETWEEN 0 AND 30),
      verified_email TEXT COLLATE NOCASE UNIQUE, modified_utc TEXT,
      PRIMARY KEY(section_id,student_id),
      FOREIGN KEY(section_id,student_id) REFERENCES enrollments(section_id,student_id)
    ) STRICT;
    INSERT OR IGNORE INTO grades(section_id,student_id) SELECT section_id,student_id FROM enrollments;
    CREATE TABLE IF NOT EXISTS grade_history(
      revision INTEGER PRIMARY KEY, section_id TEXT,student_id TEXT, field TEXT,old_value TEXT,new_value TEXT,
      changed_utc TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS assignment_reviews(
      section_id TEXT NOT NULL, student_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('제출','기록 누락','미제출','미확인')),
      reason TEXT NOT NULL, file_count INTEGER NOT NULL CHECK(file_count>=0),
      source_sha256 TEXT, reviewed_utc TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(section_id,student_id),
      FOREIGN KEY(section_id,student_id) REFERENCES grades(section_id,student_id)
    ) STRICT;
    DROP VIEW IF EXISTS 성적대장;
    CREATE VIEW 성적대장 AS
      SELECT a.분반,a.순번,a.학번,a.성명,a.학과,a.총수업일수,a.출석,a.공결,a.결석,a.지각,a.조퇴,a.미기재,
      g.attendance AS 출결점수,g.assignment AS 과제점수,g.final_exam AS 기말점수,
      round(g.attendance+g.assignment+g.final_exam, 6) AS 총점,
      coalesce(r.status,'미확인') AS 과제상태,r.reason AS 검토내역,r.file_count AS 파일수,
      g.verified_email AS 확인된구글이메일,
      CASE WHEN g.attendance IS NULL OR g.assignment IS NULL OR g.final_exam IS NULL THEN '점수 미입력'
           WHEN g.verified_email IS NULL THEN '계정 미확인' ELSE '검토 가능' END AS 입력상태
      FROM 학생별출결 a JOIN grades g ON g.section_id=a.분반 AND g.student_id=a.학번
      LEFT JOIN assignment_reviews r ON r.section_id=g.section_id AND r.student_id=g.student_id;
    CREATE TRIGGER IF NOT EXISTS grade_limits_insert BEFORE INSERT ON grades
    WHEN NEW.assignment>20 OR (NEW.attendance IS NOT NULL AND NEW.attendance IS NOT
      (SELECT max(0,50-3*결석) FROM 학생별출결 WHERE 분반=NEW.section_id AND 학번=NEW.student_id))
    BEGIN SELECT RAISE(ABORT,'성적 범위 또는 출결 산식 오류'); END;
    CREATE TRIGGER IF NOT EXISTS grade_limits_update BEFORE UPDATE OF assignment,attendance ON grades
    WHEN NEW.assignment>20 OR NEW.attendance IS NOT
      (SELECT max(0,50-3*결석) FROM 학생별출결 WHERE 분반=NEW.section_id AND 학번=NEW.student_id)
    BEGIN SELECT RAISE(ABORT,'성적 범위 또는 출결 산식 오류'); END;
    CREATE TRIGGER IF NOT EXISTS attendance_log AFTER UPDATE OF attendance ON grades
    WHEN NEW.attendance IS NOT OLD.attendance
    BEGIN
      INSERT INTO grade_history(section_id,student_id,field,old_value,new_value)
      VALUES(NEW.section_id,NEW.student_id,'attendance',OLD.attendance,NEW.attendance);
    END;
    UPDATE grades AS g SET attendance=(SELECT max(0,50-3*결석) FROM 학생별출결 WHERE 분반=g.section_id AND 학번=g.student_id),
      modified_utc=CURRENT_TIMESTAMP
      WHERE attendance IS NOT (SELECT max(0,50-3*결석) FROM 학생별출결 WHERE 분반=g.section_id AND 학번=g.student_id);
    INSERT OR IGNORE INTO notes VALUES ('성적대장','NULL은 미입력. 0점과 구분. 기말은 30점 만점. 자동 환산 및 자동 공개 없음.'),
     ('확인된구글이메일','교수자가 학생 본인임을 확인한 Google 로그인 이메일만 입력. 자기신고한 프로필이나 MS365 주소로 자동 연결하지 않음.');
    INSERT OR REPLACE INTO notes VALUES
     ('성적대장','출결 50점에서 결석당 3점 차감. 공결과 미기재 제외. 과제 20점, 기말 30점. 빈 점수는 미입력으로 총점 미산출.'),
     ('과제상태','필수 칸 작성 및 사진 1장 이상이면 20점. 기록 누락 시 18점. 미제출 점수는 별도 결정 전까지 미입력.');
    PRAGMA user_version=3;
    COMMIT;
    """)

def template(db,path):
    with private(path).open('x',encoding='utf-8-sig',newline='') as fp:
        writer=csv.writer(fp)
        writer.writerow(['분반','학번','이름',*FIELDS])
        for row in db.execute("SELECT 분반,학번,성명,출결점수,과제점수,기말점수,확인된구글이메일 FROM 성적대장 ORDER BY 분반,순번"):
            writer.writerow(row)

def ingest(db,path,replace=False):
    changes=0
    seen=set()
    with private(path).open(encoding='utf-8-sig',newline='') as fp,db:
        db.execute('BEGIN IMMEDIATE')
        src=csv.DictReader(fp)
        keys=src.fieldnames or []
        require({'분반','학번','이름'}.issubset(keys) and set(keys).intersection(FIELDS)
                and len(set(keys))==len(keys) and not set(keys).difference(['분반','학번','이름',*FIELDS]),'CSV 머리글 확인 필요')
        for i,r in enumerate(src,2):
            require(None not in r and None not in r.values(), f'{i}행 열 개수 오류')
            sid,sn=r['분반'].strip(),r['학번'].strip()
            require(sn not in seen,f'{i}행 중복 학번')
            seen.add(sn)
            current=db.execute("SELECT g.*,s.name FROM grades g JOIN students s USING(student_id) WHERE section_id=? AND student_id=?",(sid,sn)).fetchone()
            require(current and clean(current['name'])==clean(r['이름']),f'{i}행 분반·학번·이름 불일치')
            for col,field in FIELDS.items():
                val=r.get(col,'').strip()
                if not val: continue
                if field=='verified_email':
                    val=val.lower()
                    require(re.fullmatch(r'[^\s@,]+@[^\s@,]+\.[^\s@,]+',val),f'{i}행 계정 주소 확인 필요')
                else:
                    require(re.fullmatch(r'[0-9]+(\.[0-9]+)?',val),f'{i}행 점수 표기 확인 필요')
                    val=float(val)
                    require(math.isfinite(val) and val<={'attendance':50,'assignment':20,'final_exam':30}[field],f'{i}행 점수 범위 확인 필요')
                old=current[field]
                if val==old: continue
                require(field!='attendance',f'{i}행 출결은 출석부에서 계산합니다.')
                require(old is None or replace,f'{i}행 기존 {col} 변경은 별도 확인 필요')
                db.execute("INSERT INTO grade_history(section_id,student_id,field,old_value,new_value) VALUES (?,?,?,?,?)",(sid,sn,field,old,val))
                db.execute(f"UPDATE grades SET {field}=?,modified_utc=CURRENT_TIMESTAMP WHERE section_id=? AND student_id=?",(val,sid,sn))
                changes+=1
    return changes

def report(db):
    for r in db.execute("SELECT 분반,count(*),count(출결점수),count(과제점수),count(기말점수),count(확인된구글이메일) FROM 성적대장 GROUP BY 분반"):
        print('%s  %d명  출결 %d  과제 %d  기말 %d  계정 확인 %d'%tuple(r))

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("database")
    action=parser.add_mutually_exclusive_group()
    action.add_argument('--init',action='store_true')
    action.add_argument('--template')
    action.add_argument('--ingest')
    parser.add_argument('--replace',action='store_true')
    a=parser.parse_args()
    db=connect(a.database,not (a.init or a.ingest))
    try:
        if a.init: prepare(db)
        if a.template: template(db,a.template)
        if a.ingest: print("변경된 항목",ingest(db,a.ingest,a.replace))
        report(db)
    finally:
        db.close()

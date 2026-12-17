import { lazy, Suspense, useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Header } from "./Header";
import { LessonAnnouncer } from "@/features/lesson/LessonAnnouncer";
import { Ms365Reminder } from "@/features/board/Ms365Reminder";

// Student lookup is enabled for the current release.
const GradePopup = import.meta.env.VITE_GRADE_POPUP !== "false"
  ? lazy(() => import("@/features/grades/GradePopup"))
  : null;

export function Layout() {
  const { pathname } = useLocation();

  // 라우트 변경 시 상단으로 스크롤
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [pathname]);

  return (
    <>
      <a href="#main" className="skip-link">
        본문으로 건너뛰기
      </a>
      <Header />
      <main id="main">
        <Outlet />
      </main>
      <LessonAnnouncer />
      <Ms365Reminder />
      {GradePopup && <Suspense fallback={null}><GradePopup /></Suspense>}
    </>
  );
}

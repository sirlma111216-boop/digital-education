import { createRoot } from "react-dom/client";
import GradeManager from "../src/features/grades/GradeManager";

createRoot(document.querySelector("#root")!).render(<GradeManager/>);

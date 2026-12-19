import { Check, Clock3, Trophy, Users, Zap } from "lucide-react";

/** Decorative example; never represents a real room, timer or player count. */
export function QuizStagePreview() {
  return (
    <div className="quiz-preview" aria-hidden="true">
      <div className="preview-top">
        <span><span className="preview-live-dot" />ภาพตัวอย่างเกม</span>
        <span><Users size={15} /> เล่นไปด้วยกัน</span>
      </div>
      <div className="preview-question">
        <span className="preview-timer"><Clock3 size={16} />20 วิ</span>
        <p>พร้อมท้าชิงแชมป์<br />รอบนี้หรือยัง?</p>
      </div>
      <div className="preview-answers">
        <span><i>▲</i> พร้อมแล้ว!</span>
        <span><i>◆</i> ลุยเลย!</span>
        <span><i>●</i> ไปกันเถอะ!</span>
        <span><i>■</i> ขอแชมป์เลย!</span>
      </div>
      <div className="preview-receipt"><Check size={16} />ทุกคำตอบมีลุ้น</div>
      <div className="preview-winner"><Trophy size={23} /><span>แชมป์คนต่อไป<b>อาจเป็นคุณ</b></span><Zap size={19} /></div>
    </div>
  );
}

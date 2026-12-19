"use client";
import { useEffect, useId, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Maximize2, ScanLine, X } from "lucide-react";
import { roomInviteUrl } from "@/lib/room-invite";

export function InviteQrCode({ value, size = 208 }: { value: string; size?: number }) {
  return <QRCodeSVG value={value} size={size} level="M" marginSize={4}
    bgColor="#ffffff" fgColor="#211630" title="QR Code เข้าร่วมห้อง QuizPop" role="img" />;
}
export function RoomInviteQr({ pin }: { pin: string }) {
  const [origin, setOrigin] = useState("");
  const url = origin ? roomInviteUrl(origin, pin) : "";
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { setOrigin(location.origin); }, []);
  useEffect(() => {
    const modal = dialog.current;
    return () => { if (modal?.open) modal.close(); };
  }, []);
  return (
    <section className="room-qr-card" aria-label="สแกน QR Code เข้าห้องเกม">
      <div className="room-qr-heading"><ScanLine size={17} /><span>SCAN TO JOIN</span></div>
      <div className="room-qr-code">
        {url ? <InviteQrCode value={url} /> : <span className="room-qr-loading">กำลังสร้าง QR Code...</span>}
      </div>
      <strong>สแกนแล้วเข้าห้องนี้ได้เลย</strong>
      <p>เปิดกล้องมือถือสแกน QR Code<br />เข้าสู่ระบบ Google แล้วกดเข้าร่วมได้ทันที</p>
      <button type="button" className="room-qr-expand" disabled={!url}
        onClick={() => dialog.current?.showModal()}>
        <Maximize2 size={15} /> ขยาย QR Code
      </button>
      <dialog className="room-qr-dialog" ref={dialog} aria-labelledby={titleId}
        onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        <button className="room-qr-close icon-button" type="button" aria-label="ปิด QR Code"
          onClick={() => dialog.current?.close()}><X size={22} /></button>
        <span className="room-qr-heading"><ScanLine size={19} /> SCAN TO JOIN</span>
        <h2 id={titleId}>มาเล่น QuizPop ด้วยกัน!</h2>
        {url && <InviteQrCode value={url} size={360} />}
        <div className="room-qr-pin">GAME PIN <strong>{pin.slice(0, 3)} {pin.slice(3)}</strong></div>
        <p>สแกนด้วยกล้องมือถือ · เข้าสู่ระบบ Google · เข้าร่วมห้อง</p>
        {url && <a className="room-qr-link" href={url}>{url}</a>}
      </dialog>
    </section>
  );
}

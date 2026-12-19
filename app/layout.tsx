import type { Metadata } from "next";
import { Chakra_Petch, Noto_Sans_Thai } from "next/font/google";
import { GameAudioProvider } from "@/components/game-audio-provider";
import "./globals.css";
import "./game-ux.css";
import "./login-help.css";
import "./game-audio.css";
import "./room-invite.css";
import "./arena-theme.css";
import "./admin-theme.css";
const bodyFont = Noto_Sans_Thai({
  subsets: ["thai", "latin"], weight: ["400", "500", "600", "700", "800", "900"],
  display: "swap", variable: "--font-body",
});
const displayFont = Chakra_Petch({
  subsets: ["thai", "latin"], weight: ["600", "700"],
  display: "swap", variable: "--font-display",
});
export const metadata: Metadata = {
  title: "QuizPop! — เล่น เรียนรู้ ลุ้นไปด้วยกัน",
  description: "เปลี่ยนทุกคำถามเป็นความสนุก สร้างห้องควิซ ชวนเพื่อน และแข่งกันแบบสด ๆ",
  icons: { icon: "/icon.svg" },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="th">
      <body className={bodyFont.variable + " " + displayFont.variable}><GameAudioProvider>{children}</GameAudioProvider></body>
    </html>
  );
}

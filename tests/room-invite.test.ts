import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import jsQR from "jsqr";
import { roomInviteUrl } from "../lib/room-invite";
import { InviteQrCode } from "../components/room-invite-qr";

test("room invites use the player join route and never carry host credentials or parameters", () => {
  assert.equal(
    roomInviteUrl("https://quizpop-sandy.vercel.app/admin?role=host&room=999999", "123456"),
    "https://quizpop-sandy.vercel.app/?join=123456",
  );
  assert.equal(roomInviteUrl("http://localhost:3000", "004219"), "http://localhost:3000/?join=004219");
  assert.throws(() => roomInviteUrl("https://quizpop-sandy.vercel.app", "invalid"));
  assert.throws(() => roomInviteUrl("javascript:alert(1)", "123456"));
});

test("an independent QR reader decodes the actual rendered invite at lobby and projection sizes", async () => {
  for (const pin of ["123456", "004219"]) {
    const value = roomInviteUrl("https://quizpop-sandy.vercel.app", pin);
    for (const size of [208, 360]) {
      const svg = renderToStaticMarkup(createElement(InviteQrCode, { value, size }));
      const { data, info } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height);
      assert.equal(decoded?.data, value, "The visible QR must decode to the correct player invite");
    }
  }
});

export function roomInviteUrl(origin: string, pin: string) {
  if (!/^\d{6}$/.test(pin)) throw new Error("รหัสห้องต้องเป็นตัวเลข 6 หลัก");
  const base = new URL(origin);
  if (base.protocol !== "https:" && base.protocol !== "http:")
    throw new Error("ลิงก์ห้องต้องใช้ HTTP หรือ HTTPS");
  const url = new URL("/", base.origin);
  url.searchParams.set("join", pin);
  return url.href;
}

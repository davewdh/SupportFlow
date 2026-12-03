import nodemailer from "nodemailer";

export function createMailTransport(url: string) {
  return nodemailer.createTransport({
    url,
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 15_000,
  });
}

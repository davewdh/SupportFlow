import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createMailTransport } from "./mail-transport.js";

@Injectable()
export class Mail {
  private readonly logger = new Logger(Mail.name);
  private transport?: ReturnType<typeof createMailTransport>;

  async send(
    email: string,
    kind: "verify-email" | "reset-password" | "accept-invitation",
    token: string,
  ) {
    const { SMTP_URL, MAIL_FROM, WEB_ORIGIN } = process.env;
    if (!SMTP_URL || !MAIL_FROM || !WEB_ORIGIN)
      throw new ServiceUnavailableException("Mail unavailable");
    const link = new URL(`/${kind}`, WEB_ORIGIN);
    // Fragments keep tokens out of HTTP access logs. The frontend submits the token in the body.
    link.hash = new URLSearchParams({ token }).toString();
    this.transport ??= createMailTransport(SMTP_URL);
    try {
      await this.transport.sendMail({
        from: MAIL_FROM,
        to: email,
        subject: "SupportFlow account action",
        text: `Open this link to continue: ${link}`,
      });
    } catch {
      this.logger.warn("Account email delivery failed");
      throw new ServiceUnavailableException("Mail unavailable");
    }
  }
}

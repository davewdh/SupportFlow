import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth } from "@nestjs/swagger";
import { z } from "zod";
import { AuthGuard, CurrentUser, type Identity } from "../auth/auth.module.js";
import { email, text, uuid, Validate, DescribeBody } from "../common/http.js";
import { OrganizationsService } from "./organizations.service.js";
import { CurrentMember, TenantGuard, type Member } from "./tenant.js";

const timeZone = z
  .string()
  .max(64)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return !/^[+-]/.test(value);
    } catch {
      return false;
    }
  });
const organization = z.strictObject({
  name: text(100),
  timeZone: timeZone.optional(),
});
const settings = organization
  .partial()
  .refine((value) => Object.keys(value).length > 0);
const profile = z.strictObject({ displayName: text(100) });
const role = z.enum(["ADMIN", "MANAGER", "AGENT"]);
const memberRole = z.strictObject({ role });
const invite = z.strictObject({ email, role });
const token = z.strictObject({ token: z.base64url().length(43) });
const ownership = z.strictObject({ memberId: uuid });
const id = new Validate(uuid);

@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller()
export class AccountController {
  constructor(private readonly service: OrganizationsService) {}

  @Get("users/me")
  async me(@CurrentUser() user: Identity) {
    return { data: await this.service.profile(user.userId) };
  }

  @Patch("users/me")
  @DescribeBody(profile)
  async update(
    @CurrentUser() user: Identity,
    @Body(new Validate(profile)) input: z.infer<typeof profile>,
  ) {
    return {
      data: await this.service.updateProfile(user.userId, input.displayName),
    };
  }

  @Get("organizations")
  async list(@CurrentUser() user: Identity) {
    return { data: await this.service.list(user.userId) };
  }

  @Post("organizations")
  @DescribeBody(organization)
  async create(
    @CurrentUser() user: Identity,
    @Body(new Validate(organization)) input: z.infer<typeof organization>,
  ) {
    return { data: await this.service.create(user.userId, input) };
  }

  @Post("invitations/accept")
  @HttpCode(200)
  @DescribeBody(token)
  async accept(
    @CurrentUser() user: Identity,
    @Body(new Validate(token)) input: z.infer<typeof token>,
  ) {
    return { data: await this.service.accept(user.userId, input.token) };
  }
}

@ApiBearerAuth()
@UseGuards(AuthGuard, TenantGuard)
@Controller("organizations/:orgId")
export class OrganizationsController {
  constructor(private readonly service: OrganizationsService) {}

  @Get()
  async get(@CurrentMember() member: Member) {
    return { data: await this.service.get(member) };
  }

  @Patch()
  @DescribeBody(settings)
  async update(
    @CurrentMember() member: Member,
    @Body(new Validate(settings)) input: z.infer<typeof settings>,
  ) {
    return { data: await this.service.update(member, input) };
  }

  @Get("members")
  async members(@CurrentMember() member: Member) {
    return { data: await this.service.members(member) };
  }

  @Patch("members/:memberId")
  @DescribeBody(memberRole)
  async updateMember(
    @CurrentMember() member: Member,
    @Param("memberId", id) memberId: string,
    @Body(new Validate(memberRole)) input: z.infer<typeof memberRole>,
  ) {
    return {
      data: await this.service.updateMember(member, memberId, input.role),
    };
  }

  @Delete("members/:memberId")
  @HttpCode(204)
  async remove(
    @CurrentMember() member: Member,
    @Param("memberId", id) memberId: string,
  ) {
    await this.service.updateMember(member, memberId);
  }

  @Post("ownership-transfer")
  @HttpCode(200)
  @DescribeBody(ownership)
  async transfer(
    @CurrentMember() member: Member,
    @Body(new Validate(ownership)) input: z.infer<typeof ownership>,
  ) {
    return { data: await this.service.transfer(member, input.memberId) };
  }

  @Get("invitations")
  async invitations(@CurrentMember() member: Member) {
    return { data: await this.service.invitations(member) };
  }

  @Post("invitations")
  @DescribeBody(invite)
  async invite(
    @CurrentMember() member: Member,
    @Body(new Validate(invite)) input: z.infer<typeof invite>,
  ) {
    return { data: await this.service.invite(member, input.email, input.role) };
  }

  @Delete("invitations/:inviteId")
  @HttpCode(204)
  async revoke(
    @CurrentMember() member: Member,
    @Param("inviteId", id) inviteId: string,
  ) {
    await this.service.revoke(member, inviteId);
  }
}

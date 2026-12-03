import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth } from "@nestjs/swagger";
import type { z } from "zod";
import { AuthGuard } from "../auth/auth.module.js";
import { uuid, Validate, DescribeBody } from "../common/http.js";
import {
  CurrentMember,
  TenantGuard,
  type Member,
} from "../organizations/tenant.js";
import {
  addComment,
  assignTicket,
  changeStatus,
  createTicket,
  dateRange,
  editTicket,
  listPage,
  listTickets,
  tagName,
  ticketVersion,
} from "./ticket.input.js";
import { TicketsService } from "./tickets.service.js";

const id = new Validate(uuid);

@ApiBearerAuth()
@UseGuards(AuthGuard, TenantGuard)
@Controller("organizations/:orgId")
export class TicketsController {
  constructor(private readonly service: TicketsService) {}

  @Get("tickets")
  list(
    @CurrentMember() member: Member,
    @Query(new Validate(listTickets)) input: z.infer<typeof listTickets>,
  ) {
    return this.service.list(member, input);
  }

  @Post("tickets")
  @DescribeBody(createTicket)
  async create(
    @CurrentMember() member: Member,
    @Body(new Validate(createTicket)) input: z.infer<typeof createTicket>,
  ) {
    return { data: await this.service.create(member, input) };
  }

  @Get("tickets/:ticketId")
  async get(
    @CurrentMember() member: Member,
    @Param("ticketId", id) ticketId: string,
  ) {
    return { data: await this.service.get(member, ticketId) };
  }

  @Patch("tickets/:ticketId")
  @DescribeBody(editTicket)
  async update(
    @CurrentMember() member: Member,
    @Param("ticketId", id) ticketId: string,
    @Body(new Validate(editTicket)) input: z.infer<typeof editTicket>,
  ) {
    return { data: await this.service.update(member, ticketId, input) };
  }

  @Put("tickets/:ticketId/assignee")
  @DescribeBody(assignTicket)
  async assign(
    @CurrentMember() member: Member,
    @Param("ticketId", id) ticketId: string,
    @Body(new Validate(assignTicket)) input: z.infer<typeof assignTicket>,
  ) {
    return {
      data: await this.service.assign(
        member,
        ticketId,
        input.version,
        input.assigneeMemberId,
      ),
    };
  }

  @Put("tickets/:ticketId/status")
  @DescribeBody(changeStatus)
  async status(
    @CurrentMember() member: Member,
    @Param("ticketId", id) ticketId: string,
    @Body(new Validate(changeStatus)) input: z.infer<typeof changeStatus>,
  ) {
    return {
      data: await this.service.changeStatus(
        member,
        ticketId,
        input.version,
        input.status,
      ),
    };
  }

  @Post("tickets/:ticketId/archive")
  @HttpCode(200)
  @DescribeBody(ticketVersion)
  async archive(
    @CurrentMember() member: Member,
    @Param("ticketId", id) ticketId: string,
    @Body(new Validate(ticketVersion)) input: z.infer<typeof ticketVersion>,
  ) {
    return {
      data: await this.service.archive(member, ticketId, input.version, true),
    };
  }

  @Post("tickets/:ticketId/restore")
  @HttpCode(200)
  @DescribeBody(ticketVersion)
  async restore(
    @CurrentMember() member: Member,
    @Param("ticketId", id) ticketId: string,
    @Body(new Validate(ticketVersion)) input: z.infer<typeof ticketVersion>,
  ) {
    return {
      data: await this.service.archive(member, ticketId, input.version, false),
    };
  }

  @Get("tickets/:ticketId/comments")
  comments(
    @CurrentMember() member: Member,
    @Param("ticketId", id) ticketId: string,
    @Query(new Validate(listPage)) page: z.infer<typeof listPage>,
  ) {
    return this.service.comments(member, ticketId, page);
  }

  @Post("tickets/:ticketId/comments")
  @DescribeBody(addComment)
  async comment(
    @CurrentMember() member: Member,
    @Param("ticketId", id) ticketId: string,
    @Body(new Validate(addComment)) input: z.infer<typeof addComment>,
  ) {
    return { data: await this.service.comment(member, ticketId, input) };
  }

  @Get("tickets/:ticketId/activity")
  activity(
    @CurrentMember() member: Member,
    @Param("ticketId", id) ticketId: string,
    @Query(new Validate(listPage)) page: z.infer<typeof listPage>,
  ) {
    return this.service.activity(member, ticketId, page);
  }

  @Get("tags")
  async tags(@CurrentMember() member: Member) {
    return { data: await this.service.tags(member) };
  }

  @Post("tags")
  @DescribeBody(tagName)
  async createTag(
    @CurrentMember() member: Member,
    @Body(new Validate(tagName)) input: z.infer<typeof tagName>,
  ) {
    return { data: await this.service.tag(member, input.name) };
  }

  @Patch("tags/:tagId")
  @DescribeBody(tagName)
  async updateTag(
    @CurrentMember() member: Member,
    @Param("tagId", id) tagId: string,
    @Body(new Validate(tagName)) input: z.infer<typeof tagName>,
  ) {
    return { data: await this.service.tag(member, input.name, tagId) };
  }

  @Delete("tags/:tagId")
  @HttpCode(204)
  async deleteTag(
    @CurrentMember() member: Member,
    @Param("tagId", id) tagId: string,
  ) {
    await this.service.deleteTag(member, tagId);
  }

  @Get("analytics/summary")
  async summary(
    @CurrentMember() member: Member,
    @Query(new Validate(dateRange)) range: z.infer<typeof dateRange>,
  ) {
    return { data: await this.service.summary(member, range) };
  }
}

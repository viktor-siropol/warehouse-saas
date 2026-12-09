import { ApiOkResponse } from '@nestjs/swagger';

import {
  LivenessResponseDto,
  ReadinessResponseDto,
} from '../common/dto/auxiliary-response.dto.js';

import { Controller, Get } from "@nestjs/common";

import { Public } from "../auth/decorators/public.decorator.js";

import { HealthService } from "./health.service.js";

@Controller("health")
@Public()
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get("live")
  @ApiOkResponse({ type: LivenessResponseDto })
  liveness() {
    return this.healthService.liveness();
  }

  @Get("ready")
  @ApiOkResponse({ type: ReadinessResponseDto })
  readiness() {
    return this.healthService.readiness();
  }
}

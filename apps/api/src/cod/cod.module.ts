import { Module } from '@nestjs/common';
import { BrandService } from '../common/brand.service.js';
import { CodController } from './cod.controller.js';
import { CodService } from './cod.service.js';

@Module({
  controllers: [CodController],
  providers: [CodService, BrandService],
  exports: [CodService],
})
export class CodModule {}

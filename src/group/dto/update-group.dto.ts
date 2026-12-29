import { IsString, IsOptional, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateGroupDto {
  @ApiPropertyOptional({
    description: 'Tên nhóm mới',
    example: 'Team Backend',
    maxLength: 255,
  })
  @IsString()
  @IsOptional()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({
    description: 'Mô tả nhóm mới',
    example: 'Nhóm phát triển backend APIs',
  })
  @IsString()
  @IsOptional()
  description?: string;
}

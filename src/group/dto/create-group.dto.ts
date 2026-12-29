import { IsString, IsNotEmpty, IsOptional, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateGroupDto {
  @ApiProperty({
    description: 'Tên nhóm',
    example: 'Team Frontend',
    maxLength: 255,
  })
  @IsString()
  @IsNotEmpty({ message: 'Tên nhóm không được để trống' })
  @MaxLength(255)
  name!: string;

  @ApiPropertyOptional({
    description: 'Mô tả nhóm',
    example: 'Nhóm phát triển giao diện người dùng',
  })
  @IsString()
  @IsOptional()
  description?: string;
}

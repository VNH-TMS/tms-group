import { IsString, IsNotEmpty, IsUUID } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class AddMemberDto {
  @ApiProperty({
    description: 'User ID (UUID) của người cần thêm vào nhóm',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsString()
  @IsNotEmpty({ message: 'userId không được để trống' })
  @IsUUID('4', { message: 'userId phải là UUID hợp lệ' })
  userId!: string;
}

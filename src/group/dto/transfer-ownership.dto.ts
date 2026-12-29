import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsUUID } from 'class-validator';

export class TransferOwnershipDto {
  @ApiProperty({
    description: 'UUID của thành viên sẽ nhận quyền Trưởng nhóm mới',
    example: '660e8400-e29b-41d4-a716-446655440000',
  })
  @IsNotEmpty({ message: 'newOwnerId là bắt buộc' })
  @IsUUID('4', { message: 'newOwnerId phải là UUID hợp lệ' })
  newOwnerId!: string;
}

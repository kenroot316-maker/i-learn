import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RefundPaymentDto, VoidPaymentDto } from './finance.controller';

describe('finance reversal DTOs', () => {
  it('rejects whitespace-only void reasons after trimming', async () => {
    const dto = plainToInstance(VoidPaymentDto, { reason: '   \t  ' });
    expect(dto.reason).toBe('');
    expect(await validate(dto)).toHaveLength(1);
  });

  it('rejects whitespace-only refund notes after trimming', async () => {
    const dto = plainToInstance(RefundPaymentDto, { note: '   \n  ' });
    expect(dto.note).toBe('');
    expect(await validate(dto)).toHaveLength(1);
  });

  it('trims surrounding whitespace from valid audit reasons', async () => {
    const voidDto = plainToInstance(VoidPaymentDto, { reason: '  Duplicate receipt  ' });
    const refundDto = plainToInstance(RefundPaymentDto, { note: '  Refund approved  ' });

    expect(voidDto.reason).toBe('Duplicate receipt');
    expect(refundDto.note).toBe('Refund approved');
    expect(await validate(voidDto)).toHaveLength(0);
    expect(await validate(refundDto)).toHaveLength(0);
  });
});

import type { OffsetOptions, Placement, ShiftOptions } from '@floating-ui/dom';

export interface IBaseOptions {
    placement: Placement;
    offsetOptions: OffsetOptions;
    showArrow: boolean;
    shiftOptions?: ShiftOptions;
}

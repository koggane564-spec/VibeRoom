import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-5 transition-colors',
  {
    variants: {
      variant: {
        default: 'border-white/10 bg-white/[0.06] text-white/80',
        outline: 'border-white/15 text-white/70',
        violet: 'border-violet-400/25 bg-violet-500/15 text-violet-200',
        green: 'border-emerald-400/20 bg-emerald-500/10 text-emerald-300',
        amber: 'border-amber-400/20 bg-amber-500/10 text-amber-200',
        rose: 'border-rose-400/20 bg-rose-500/10 text-rose-200',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };

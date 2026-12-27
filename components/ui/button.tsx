import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#07070c] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        brand:
          'bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 text-white shadow-[0_12px_32px_-12px_rgba(217,70,239,0.75)] hover:brightness-110 active:scale-[0.98]',
        default: 'bg-white text-slate-950 hover:bg-white/90 active:scale-[0.98]',
        outline:
          'border border-white/15 bg-white/[0.04] text-white hover:border-white/25 hover:bg-white/[0.09] active:scale-[0.98]',
        secondary:
          'bg-white/[0.08] text-white hover:bg-white/[0.13] active:scale-[0.98]',
        ghost: 'text-white/70 hover:bg-white/[0.07] hover:text-white',
        destructive:
          'bg-red-500/15 text-red-200 hover:bg-red-500/25 active:scale-[0.98]',
        link: 'text-violet-300 underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-10 px-4 py-2',
        sm: 'h-8 rounded-lg px-3 text-xs',
        lg: 'h-12 rounded-2xl px-6 text-base',
        icon: 'h-9 w-9',
        'icon-sm': 'h-8 w-8 rounded-lg',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };

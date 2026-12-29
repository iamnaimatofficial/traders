import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const look = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-control font-bold whitespace-nowrap transition-colors select-none disabled:cursor-not-allowed disabled:bg-tint disabled:text-quiet [&_svg]:pointer-events-none [&_svg]:size-5 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-navy text-white hover:bg-navy-soft',
        outline: 'bg-white text-ink inset-ring inset-ring-line-strong hover:bg-canvas',
        quiet: 'text-blue hover:bg-tint',
        ghost: 'text-ink hover:bg-canvas',
        next: 'bg-yellow text-navy hover:bg-yellow-soft',
        onNavy: 'text-white inset-ring inset-ring-navy-edge hover:bg-navy-soft',
        danger: 'bg-white text-rose inset-ring inset-ring-line-strong hover:bg-rose-tint',
        destructive: 'bg-rose text-white hover:bg-[#8f1d17]',
      },
      size: {
        default: 'min-h-12 px-5 text-[15px]',
        sm: 'min-h-11 px-4 text-[15px]',
        lg: 'min-h-13 px-6 text-base',
        icon: 'size-11',
        'icon-sm': 'size-11',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

/** The look of a button, for links that act like one. */
const buttonVariants = ({ className, ...options } = {}) => cn(look(options), className);

function Button({ className, variant, size, ...props }) {
  return <ButtonPrimitive data-slot="button" className={buttonVariants({ variant, size, className })} {...props} />;
}

export { Button, buttonVariants };

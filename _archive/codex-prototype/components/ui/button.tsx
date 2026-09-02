import * as React from 'react';
import { cn } from '@/lib/utils';

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'sm' | 'md' };
export const Button = React.forwardRef<HTMLButtonElement, Props>(({ className, variant = 'primary', size = 'md', ...props }, ref) => (
  <button ref={ref} className={cn('inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dba943] focus-visible:ring-offset-2', size === 'sm' ? 'h-9 px-3 text-xs' : 'h-11 px-4 text-sm', variant === 'primary' && 'bg-[#dba943] text-[#15382f] hover:bg-[#e5b858]', variant === 'secondary' && 'border border-[#ced9d1] bg-white text-[#24483e] hover:bg-[#f2f6f2]', variant === 'danger' && 'bg-[#b7483f] text-white hover:bg-[#a13d35]', variant === 'ghost' && 'text-[#526b61] hover:bg-[#edf2ee]', className)} {...props} />
));
Button.displayName = 'Button';

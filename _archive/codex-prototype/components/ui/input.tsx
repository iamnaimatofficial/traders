import * as React from 'react';
import { cn } from '@/lib/utils';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => <input ref={ref} className={cn('h-11 w-full rounded-xl border border-[#ced9d1] bg-white px-3.5 text-sm text-[#18352d] outline-none transition placeholder:text-[#91a098] focus:border-[#c09335] focus:ring-3 focus:ring-[#dba943]/15 disabled:bg-[#f1f4f1]', className)} {...props} />);
Input.displayName = 'Input';
export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => <select ref={ref} className={cn('h-11 w-full rounded-xl border border-[#ced9d1] bg-white px-3.5 text-sm text-[#18352d] outline-none transition focus:border-[#c09335] focus:ring-3 focus:ring-[#dba943]/15', className)} {...props} />);
Select.displayName = 'Select';
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => <textarea ref={ref} className={cn('min-h-24 w-full resize-y rounded-xl border border-[#ced9d1] bg-white px-3.5 py-3 text-sm text-[#18352d] outline-none transition placeholder:text-[#91a098] focus:border-[#c09335] focus:ring-3 focus:ring-[#dba943]/15', className)} {...props} />);
Textarea.displayName = 'Textarea';
export function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) { return <label className="grid gap-1.5 text-sm font-medium text-[#36584e]"><span>{label}</span>{children}{error && <span className="text-xs font-medium text-[#b7483f]">{error}</span>}</label>; }

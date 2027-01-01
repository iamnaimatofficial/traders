import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BadgeCheck, Banknote, LogOut, Route as RouteIcon, UserRound } from 'lucide-react';
import type { ChangeEvent, ReactNode } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Callout } from '@/components/ui/callout';
import { DatePicker } from '@/components/ui/date-picker';
import { Field, FormAlert, Input, Select, Textarea } from '@/components/ui/field';
import { useServerErrors } from '@/lib/use-server-errors';
import { useSession } from '@/features/auth/session';
import { reportSessionEnded } from '@/features/auth/session-expiry';
import { fetchRoles, roleBooksOrders, rolesQueryKey } from '@/features/roles/roles.api';
import {
  ROUTE_DAY_LABELS,
  activeRecoveryAreasQueryKey,
  fetchActiveRecoveryAreas,
} from '@/features/recovery/recovery.api';
import type { RecoveryArea } from '@/features/recovery/recovery.api';
import { SALARY_TYPE_LABELS, paysCommission, paysSalary } from './pay';
import type { SalaryType } from './pay';
import { createUser, updateUser } from './users.api';
import type { ManagedUser } from './users.api';

/**
 * Create/edit dialog for a user.
 *
 * The form covers a staff record, not just a login: who they are, how to reach
 * them, when they joined, what they may do, and how they are paid. That is a lot
 * of fields, so they are grouped into four labelled sections rather than left as
 * one long column — the operator is filling in a person, and the sections are
 * the order they would be asked about.
 *
 * Password behaves differently in the two modes: required on create, optional
 * on edit where a blank field means "leave the current password alone". The
 * schema is built per mode so the rule is enforced, not merely documented.
 *
 * The role is chosen from the roles table rather than a fixed list, and the
 * area-route section appears only for a role that can book orders — decided by
 * the role's `orders.book` permission, never by its name, so a business that
 * renames Order Booker or adds a second field role keeps working.
 */

/** Mirrors the server's rule. Punctuation is free; the digit count is not. */
const phoneShape = z
  .string()
  .trim()
  .refine((value) => /^\+?[\d\s().-]+$/.test(value), 'Enter a phone number using digits.')
  .refine((value) => value.replace(/\D/g, '').length >= 7, 'That phone number is too short.')
  .refine((value) => value.replace(/\D/g, '').length <= 15, 'That phone number is too long.');

const optional = <T extends z.ZodTypeAny>(inner: T) => z.union([z.literal(''), inner]);

const moneyShape = z
  .string()
  .trim()
  .refine((value) => value === '' || /^\d+(\.\d{1,2})?$/.test(value), 'Enter an amount of 0 or more.');
const rateShape = moneyShape.refine((value) => value === '' || Number(value) <= 100, 'Cannot be more than 100%.');

function buildSchema(mode: 'create' | 'edit') {
  const password =
    mode === 'create'
      ? z
          .string()
          .min(8, 'Password must be at least 8 characters.')
          .max(128, 'Password must be 128 characters or fewer.')
      : z
          .string()
          .max(128, 'Password must be 128 characters or fewer.')
          .refine((value) => value === '' || value.length >= 8, 'Password must be at least 8 characters.');

  return z
    .object({
      name: z
        .string()
        .trim()
        .min(2, 'Name must be at least 2 characters.')
        .max(100, 'Name must be 100 characters or fewer.'),
      phone: z.string().trim().min(1, 'Phone number is required.').pipe(phoneShape),
      secondaryPhone: optional(phoneShape),
      email: optional(z.string().trim().email('Enter a valid email address.')),
      address: optional(z.string().trim().max(300, 'Address must be 300 characters or fewer.')),
      cnic: optional(
        z.string().trim().refine((value) => value.replace(/\D/g, '').length === 13, 'A CNIC has 13 digits, like 12345-1234567-1.'),
      ),
      joiningDate: z.string().min(1, 'Choose the joining date.'),
      salaryType: z.enum(['FIXED', 'COMMISSION', 'SALARY_COMMISSION']),
      salary: moneyShape,
      commissionRate: rateShape,
      recoveryRate: rateShape,
      password,
      roleId: z.string().min(1, 'Choose a role.'),
      routeIds: z.array(z.string()),
      active: z.boolean(),
    })
    .superRefine((value, ctx) => {
      // The same rule the server applies, worded the same way. Without it a
      // "paid by commission" user can be saved with a commission of zero — a
      // record that looks complete and pays nobody.
      if (paysSalary(value.salaryType) && !(Number(value.salary) > 0)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['salary'], message: 'Enter the salary.' });
      }
      if (paysCommission(value.salaryType) && !(Number(value.commissionRate) > 0) && !(Number(value.recoveryRate) > 0)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['commissionRate'],
          message: 'Enter a percentage on sales, on recovery, or both.',
        });
      }
    });
}

type UserFormValues = z.infer<ReturnType<typeof buildSchema>>;

const FIELDS = [
  'name',
  'phone',
  'secondaryPhone',
  'email',
  'address',
  'cnic',
  'joiningDate',
  'salaryType',
  'salary',
  'commissionRate',
  'recoveryRate',
  'password',
  'roleId',
  'routeIds',
  'active',
] as const;

/** Order-independent comparison, so re-ticking the same boxes is not a change. */
function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const other = new Set(b);
  return a.every((value) => other.has(value));
}

const today = () => new Date().toISOString().slice(0, 10);

export function UserFormDialog({
  open,
  onClose,
  user,
  isSelf,
  defaultName,
  defaultRoleId,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  /** Present when editing; absent when creating. */
  user: ManagedUser | null;
  isSelf: boolean;
  /** Prefills the name when opened from a search that found nobody. */
  defaultName?: string;
  /** Preselects a role — the sale screen opens this wanting an order booker. */
  defaultRoleId?: string;
  /**
   * Called with the newly created user, for a caller filling a field it is in
   * the middle of. Create only: an edit hands back a record the caller has.
   */
  onCreated?: (created: ManagedUser) => void;
}) {
  const mode = user ? 'edit' : 'create';
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [mustSignInAgain, setMustSignInAgain] = useState(false);

  // Only active roles can be assigned, which is what the server enforces too.
  // A user already holding a role that has since been retired keeps it until
  // somebody moves them.
  const rolesQuery = useQuery({
    queryKey: rolesQueryKey({ status: 'active', pageSize: 100 }),
    queryFn: ({ signal }) => fetchRoles({ search: '', status: 'active', page: 1, pageSize: 100 }, signal),
    enabled: open,
    staleTime: 60_000,
  });

  const roles = useMemo(() => rolesQuery.data?.data ?? [], [rolesQuery.data]);

  const form = useForm<UserFormValues>({
    resolver: zodResolver(buildSchema(mode)),
    defaultValues: {
      name: '',
      phone: '',
      secondaryPhone: '',
      email: '',
      address: '',
      cnic: '',
      joiningDate: today(),
      salaryType: 'FIXED',
      salary: '',
      commissionRate: '',
      recoveryRate: '',
      password: '',
      roleId: '',
      routeIds: [],
      active: true,
    },
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(
      user
        ? {
            name: user.name,
            phone: user.phone ?? '',
            secondaryPhone: user.secondaryPhone ?? '',
            email: user.email ?? '',
            address: user.address ?? '',
            cnic: user.cnic ?? '',
            joiningDate: user.joiningDate.slice(0, 10),
            salaryType: user.salaryType,
            // Zero is what the column holds for the figure the pay type does not
            // use; showing it would put a meaningless 0 in the box the operator
            // is about to fill in.
            salary: Number(user.salary) > 0 ? user.salary : '',
            commissionRate: Number(user.commissionRate) > 0 ? user.commissionRate : '',
            recoveryRate: Number(user.recoveryRate) > 0 ? user.recoveryRate : '',
            password: '',
            roleId: user.roleId,
            routeIds: user.routes.map((route) => route.id),
            active: user.active,
          }
        : {
            name: defaultName ?? '',
            phone: '',
            secondaryPhone: '',
            email: '',
            address: '',
            cnic: '',
            joiningDate: today(),
            salaryType: 'FIXED',
            salary: '',
            commissionRate: '',
            recoveryRate: '',
            password: '',
            roleId: defaultRoleId ?? '',
            routeIds: [],
            active: true,
          },
    );
  }, [open, user, defaultName, defaultRoleId, reset]);

  const selectedRoleId = form.watch('roleId');
  const selectedRoutes = form.watch('routeIds');
  const salaryType = form.watch('salaryType');
  const selectedRole = roles.find((role) => role.id === selectedRoleId);

  /** A mistyped figure in a field the new type hides would stop the save with nothing to show for it. */
  const clearHiddenPay = (event: ChangeEvent<HTMLSelectElement>) => {
    const type = event.target.value as SalaryType;
    const { salary, commissionRate, recoveryRate } = form.getValues();
    if (!paysSalary(type) && !moneyShape.safeParse(salary).success) form.setValue('salary', '');
    if (paysCommission(type)) return;
    if (!rateShape.safeParse(commissionRate).success) form.setValue('commissionRate', '');
    if (!rateShape.safeParse(recoveryRate).success) form.setValue('recoveryRate', '');
  };

  // The permission decides, not the name. Until the roles arrive, an existing
  // booker's own answer stands, so their assigned rounds are never briefly
  // hidden from the person editing them.
  const canBookOrders = selectedRole
    ? roleBooksOrders(selectedRole)
    : (user?.canBookOrders ?? false) && selectedRoleId === user?.roleId;

  const areasQuery = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => fetchActiveRecoveryAreas(signal),
    enabled: open && canBookOrders,
    staleTime: 60_000,
  });

  const applyServerErrors = useServerErrors<UserFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: UserFormValues) => {
      // A role that cannot book orders holds no routes. Clearing them here means
      // moving a booker to an office role in one save also releases their
      // rounds, rather than being refused with an error about a section the
      // form has already hidden.
      const routeIds = canBookOrders ? values.routeIds : [];

      // Whatever the type does not use is sent as zero, matching what the
      // server stores, so the two never disagree about what was saved.
      const salary = paysSalary(values.salaryType) ? values.salary || '0' : '0';
      const commissionRate = paysCommission(values.salaryType) ? values.commissionRate || '0' : '0';
      const recoveryRate = paysCommission(values.salaryType) ? values.recoveryRate || '0' : '0';

      if (!user) {
        return createUser({
          name: values.name,
          phone: values.phone,
          secondaryPhone: values.secondaryPhone || null,
          email: values.email || null,
          address: values.address || null,
          cnic: values.cnic || null,
          joiningDate: values.joiningDate,
          salaryType: values.salaryType,
          salary,
          commissionRate,
          recoveryRate,
          password: values.password,
          roleId: values.roleId,
          routeIds,
          active: values.active,
        });
      }

      // Only changed fields are sent, so an edit never rewrites a password, a
      // role, or an address the administrator did not touch. An emptied
      // optional field sends `''`, which the server reads as "clear it" — a
      // missing key means "leave alone", and the two must not be confused.
      const changedPay =
        values.salaryType !== user.salaryType ||
        salary !== user.salary ||
        commissionRate !== user.commissionRate ||
        recoveryRate !== user.recoveryRate;

      return updateUser(user.id, {
        ...(values.name === user.name ? {} : { name: values.name }),
        ...(values.phone === (user.phone ?? '') ? {} : { phone: values.phone }),
        ...(values.secondaryPhone === (user.secondaryPhone ?? '') ? {} : { secondaryPhone: values.secondaryPhone }),
        ...(values.email === (user.email ?? '') ? {} : { email: values.email }),
        ...(values.address === (user.address ?? '') ? {} : { address: values.address }),
        ...(values.cnic === (user.cnic ?? '') ? {} : { cnic: values.cnic }),
        ...(values.joiningDate === user.joiningDate.slice(0, 10) ? {} : { joiningDate: values.joiningDate }),
        ...(changedPay ? { salaryType: values.salaryType, salary, commissionRate, recoveryRate } : {}),
        ...(values.roleId === user.roleId ? {} : { roleId: values.roleId }),
        ...(sameSet(routeIds, user.routes.map((route) => route.id)) ? {} : { routeIds }),
        ...(values.active === user.active ? {} : { active: values.active }),
        ...(values.password === '' ? {} : { password: values.password }),
      });
    },
    onSuccess: async (saved, values) => {
      // Changing your own credentials or role ends every session you hold — the
      // server bumps `tokenVersion` and issues no replacement cookie, so the
      // session this tab is using died the moment the save succeeded.
      //
      // Nothing may be refetched in that case: the next request would 401 and
      // bounce the user to the sign-in screen with no explanation of what they
      // had just done. The dialog says it plainly instead, and signs them out
      // when they acknowledge it.
      //
      // The phone counts alongside the email now — both are identifiers, and
      // changing either invalidates the session the same way.
      const endsThisSession =
        isSelf &&
        (values.password !== '' ||
          values.phone !== (user?.phone ?? '') ||
          values.email !== (user?.email ?? '') ||
          values.roleId !== user?.roleId);

      if (endsThisSession) {
        setMustSignInAgain(true);
        return;
      }

      await queryClient.invalidateQueries({ queryKey: ['users'] });
      // A round may have moved between people, so anything listing areas is stale.
      await queryClient.invalidateQueries({ queryKey: ['recovery-areas'] });
      if (!user) onCreated?.(saved);
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const noChanges = mode === 'edit' && !form.formState.isDirty;

  // Replaces the form rather than stacking a second dialog over it: the edit is
  // already saved, so there is nothing left to go back to.
  if (mustSignInAgain) {
    return <ReauthNotice />;
  }

  const formId = 'user-form';

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={user ? `Edit ${user.name}` : 'Add user'}
      description={
        user
          ? 'Changing the password, phone or email ends this user’s active sessions.'
          : 'The new user can sign in with their phone number as soon as you save.'
      }
      /* The actions live outside the scrolling body, so on a short screen they
         stay reachable instead of being stranded below a long form. */
      footer={
        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={mutation.isPending} disabled={noChanges}>
            {mutation.isPending ? 'Saving…' : user ? 'Save changes' : 'Create user'}
          </Button>
        </div>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })}
        className="grid grid-cols-1 gap-6 p-5"
      >
        <Section icon={UserRound} title="Person" description="Who this record is for.">
          <Field label="Full name" required error={form.formState.errors.name?.message} span="full">
            {(controlProps) => <Input {...controlProps} autoComplete="name" {...form.register('name')} />}
          </Field>

          <Field
            label="CNIC"
            description="Optional. 13 digits."
            error={form.formState.errors.cnic?.message}
          >
            {(controlProps) => (
              <Input {...controlProps} inputMode="numeric" placeholder="35202-1234567-1" {...form.register('cnic')} />
            )}
          </Field>

          <Field label="Joining date" error={form.formState.errors.joiningDate?.message}>
            {(controlProps) => (
              <Controller
                control={form.control}
                name="joiningDate"
                render={({ field }) => (
                  <DatePicker
                    {...controlProps}
                    ref={field.ref}
                    name={field.name}
                    value={field.value ?? ''}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    max={today()}
                  />
                )}
              />
            )}
          </Field>

          <Field label="Address" description="Optional." error={form.formState.errors.address?.message} span="full">
            {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('address')} />}
          </Field>
        </Section>

        <Section
          icon={BadgeCheck}
          title="Contact and sign-in"
          description="The phone number and the email address are both sign-in identifiers. The second number is contact only."
        >
          <Field
            label="Phone number"
            required
            description="They sign in with this."
            error={form.formState.errors.phone?.message}
          >
            {(controlProps) => (
              <Input {...controlProps} inputMode="tel" placeholder="0300 1234567" {...form.register('phone')} />
            )}
          </Field>

          <Field
            label="Second phone"
            description="Optional. Cannot be used to sign in."
            error={form.formState.errors.secondaryPhone?.message}
          >
            {(controlProps) => (
              <Input {...controlProps} inputMode="tel" placeholder="042 35700001" {...form.register('secondaryPhone')} />
            )}
          </Field>

          <Field label="Email address" description="Optional." error={form.formState.errors.email?.message}>
            {(controlProps) => <Input {...controlProps} type="email" autoComplete="off" {...form.register('email')} />}
          </Field>

          <Field
            label="Password"
            required={mode === 'create'}
            description={mode === 'edit' ? 'Leave blank to keep the current password.' : 'At least 8 characters.'}
            error={form.formState.errors.password?.message}
          >
            {(controlProps) => (
              <Input {...controlProps} type="password" autoComplete="new-password" {...form.register('password')} />
            )}
          </Field>
        </Section>

        <Section icon={Banknote} title="Pay" description="Worked out each month in Payroll.">
          <Field label="Paid by" required error={form.formState.errors.salaryType?.message}>
            {(controlProps) => (
              <Select {...controlProps} {...form.register('salaryType', { onChange: clearHiddenPay })}>
                {(Object.keys(SALARY_TYPE_LABELS) as SalaryType[]).map((type) => (
                  <option key={type} value={type}>
                    {SALARY_TYPE_LABELS[type]}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          {/* Only what the type uses: a greyed-out salary beside a live
              percentage only invites somebody to fill in the wrong one. */}
          {paysSalary(salaryType) && (
            <Field label="Salary" required error={form.formState.errors.salary?.message}>
              {(controlProps) => (
                <Input {...controlProps} inputMode="decimal" placeholder="45000" {...form.register('salary')} />
              )}
            </Field>
          )}
          {paysCommission(salaryType) && (
            <>
              <Field
                label="% on sales"
                description="Of the sales they book, less returns."
                error={form.formState.errors.commissionRate?.message}
              >
                {(controlProps) => <Input {...controlProps} inputMode="decimal" placeholder="2" {...form.register('commissionRate')} />}
              </Field>
              <Field
                label="% on recovery"
                description="Of money paid later on credit they sold."
                error={form.formState.errors.recoveryRate?.message}
              >
                {(controlProps) => <Input {...controlProps} inputMode="decimal" placeholder="4" {...form.register('recoveryRate')} />}
              </Field>
              {selectedRole && !canBookOrders && (
                <Callout tone="warning" className="sm:col-span-2">
                  This role cannot book orders, so these percentages will earn nothing.
                </Callout>
              )}
            </>
          )}
        </Section>

        <Section icon={RouteIcon} title="Access" description="What this user may do, and where they work.">
          <Field
            label="Role"
            required
            description={
              isSelf ? 'You cannot change your own role.' : (selectedRole?.description ?? 'Decides what this user may do.')
            }
            error={form.formState.errors.roleId?.message}
          >
            {(controlProps) => (
              <Select {...controlProps} disabled={isSelf || rolesQuery.isPending} {...form.register('roleId')}>
                <option value="">{rolesQuery.isPending ? 'Loading roles…' : 'Choose a role…'}</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
                {/* A role retired since this user was put into it still names
                    itself, rather than leaving the picker looking empty. */}
                {user && !roles.some((role) => role.id === user.roleId) && (
                  <option value={user.roleId}>{user.role.name} (inactive)</option>
                )}
              </Select>
            )}
          </Field>

          <label className="flex items-center gap-2.5 self-end pb-2 text-sm font-medium">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-input accent-primary"
              disabled={isSelf}
              {...form.register('active')}
            />
            Active
            <span className="text-xs font-normal text-muted-foreground">
              {isSelf ? 'You cannot deactivate your own account.' : 'Inactive users cannot sign in.'}
            </span>
          </label>

          {canBookOrders && (
            <RouteAssignment
              areas={areasQuery.data ?? []}
              loading={areasQuery.isPending}
              selected={selectedRoutes}
              onToggle={(areaId, checked) =>
                form.setValue(
                  'routeIds',
                  checked ? [...selectedRoutes, areaId] : selectedRoutes.filter((id) => id !== areaId),
                  { shouldDirty: true },
                )
              }
              error={form.formState.errors.routeIds?.message}
            />
          )}
        </Section>

        {formError && <FormAlert>{formError}</FormAlert>}
      </form>
    </Dialog>
  );
}

/**
 * One labelled group of fields.
 *
 * The form asks for eleven things, which as a single column is a wall. Grouping
 * them under headings the operator would recognise — person, contact, pay,
 * access — turns it into four short questions instead of one long one.
 *
 * The inner grid is one column until `sm`, so on a phone every field is
 * full-width and nothing is squeezed into half a screen.
 */
function Section({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: typeof UserRound;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="grid grid-cols-1 gap-4">
      <div className="flex items-start gap-2.5 border-b border-border pb-2">
        <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{title}</h3>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-2">{children}</div>
    </section>
  );
}

/**
 * The rounds an order booker works.
 *
 * A checkbox list rather than a multi-select: there are rarely more than a
 * dozen rounds, each needs its day beside it to be recognisable, and a native
 * multi-select is the control users most reliably get wrong.
 *
 * A round already worked by somebody else is not listed as unavailable here —
 * the server refuses it by name, which is a better message than a disabled box
 * with no explanation, and it cannot go stale between render and save.
 */
function RouteAssignment({
  areas,
  loading,
  selected,
  onToggle,
  error,
}: {
  areas: RecoveryArea[];
  loading: boolean;
  selected: string[];
  onToggle: (areaId: string, checked: boolean) => void;
  error?: string;
}) {
  return (
    <fieldset className="grid grid-cols-1 gap-2 rounded-lg border border-border p-4 sm:col-span-2">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium text-foreground">
        <RouteIcon aria-hidden className="h-4 w-4" />
        Area routes
      </legend>
      <p className="text-xs text-muted-foreground">
        The rounds this booker works. Only a role that can book orders may hold one. A round can be shared — a street
        divided between two bookers, each calling on their own shops along it, is one area with both of them on it — so
        assigning one here takes nothing away from anybody else.
      </p>

      {loading ? (
        <p className="py-2 text-sm text-muted-foreground">Loading routes…</p>
      ) : areas.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          No active recovery areas yet. Create one under Settings → Recovery areas before assigning a round.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {areas.map((area) => (
            <label key={area.id} className="flex items-center gap-2.5 rounded-md px-1 py-1 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-input accent-primary"
                checked={selected.includes(area.id)}
                onChange={(event) => onToggle(area.id, event.target.checked)}
              />
              <span className="font-medium text-foreground">{area.name}</span>
              <span className="text-xs text-muted-foreground">{ROUTE_DAY_LABELS[area.routeDay]}</span>
            </label>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Shown after an administrator changes their own credentials or role.
 *
 * The save succeeded and the session it was made with no longer exists, so
 * there is nothing to return to and nothing safe to refetch. The only honest
 * next step is signing in again.
 */
function ReauthNotice() {
  const navigate = useNavigate();
  const { signOut } = useSession();

  const finish = async () => {
    reportSessionEnded({ reason: 'credentials-changed' });
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <Dialog open onClose={() => void finish()} title="Sign in again" description="Your changes were saved.">
      <div className="grid grid-cols-1 gap-4 p-5">
        <Callout tone="warning">
          Changing your own password, phone number, email address or role ends every session you have open, including
          this one. Sign in again with your new details to carry on.
        </Callout>
      </div>
      <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
        <Button onClick={() => void finish()}>
          <LogOut aria-hidden className="h-4 w-4" />
          Sign in again
        </Button>
      </div>
    </Dialog>
  );
}

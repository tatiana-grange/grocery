import type { AdminSlotDetail } from '@grocery/openapi-generator/client/types.gen'
import { Button } from '@grocery/ui/components/primitives/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@grocery/ui/components/primitives/dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@grocery/ui/components/primitives/form'
import { Input } from '@grocery/ui/components/primitives/input'
import { NativeSelect } from '@grocery/ui/components/primitives/native-select'
import { toast } from '@grocery/ui/components/primitives/sonner'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import {
  createSlot,
  invalidateParticipation,
  updateSlot,
} from '@/features/admin-participation/utils/admin-participation-queries'
import {
  createSlotFormSchema,
  MAX_LABEL_LENGTH,
  MAX_PLACES,
  type SlotFormValues,
  toInstant,
  toTimeInput,
} from '@/features/admin-participation/utils/slot-form'
import { suppliersQueryOptions } from '@/features/catalog/utils/catalog-queries'
import { toDateInput } from '@/features/common/lib/date-input'
import { getParticipationRefusalMessage } from '@/features/participation/utils/participation-refusal'

interface SlotFormDialogProps {
  /** The slot to edit. Leave it out to create a new one. */
  slot?: AdminSlotDetail
  onClose: () => void
}

function getInitialValues(slot?: AdminSlotDetail): SlotFormValues {
  if (!slot) {
    return { roleLabel: '', date: '', startTime: '', endTime: '', places: '1', supplierId: '' }
  }
  return {
    roleLabel: slot.roleLabel,
    date: toDateInput(slot.startsAt),
    startTime: toTimeInput(slot.startsAt),
    endTime: toTimeInput(slot.endsAt),
    places: String(slot.places),
    supplierId: slot.supplier?.id ?? '',
  }
}

interface SupplierOption {
  id: string
  name: string
  isArchived: boolean
}

/**
 * The suppliers that can be picked, plus the slot's own supplier even when it is archived or not
 * loaded yet, so the select always shows what the slot holds.
 */
function getSupplierOptions(
  slot: AdminSlotDetail | undefined,
  suppliers: { id: string; name: string }[],
): SupplierOption[] {
  const options = suppliers.map(({ id, name }) => ({ id, name, isArchived: false }))
  const own = slot?.supplier
  if (own && !options.some((option) => option.id === own.id)) options.unshift({ ...own })
  return options
}

/**
 * Creates a slot, or edits one. The date and the times are read and written in the browser's time
 * zone. Once somebody is signed up, they are locked and the slot keeps its exact start and end.
 */
export function SlotFormDialog({ slot, onClose }: SlotFormDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [refusal, setRefusal] = useState<string | null>(null)
  const isLocked = slot !== undefined && slot.signedUpCount > 0
  const isSupplierLocked = slot?.isSupplierLocked === true
  const suppliers = useQuery(suppliersQueryOptions())
  const supplierOptions = getSupplierOptions(slot, suppliers.data?.data ?? [])

  const form = useForm<SlotFormValues>({
    resolver: zodResolver(createSlotFormSchema(t, { timesLocked: isLocked })),
    defaultValues: getInitialValues(slot),
  })

  const mutation = useMutation({
    mutationFn: (values: SlotFormValues) => {
      const body = {
        roleLabel: values.roleLabel.trim(),
        places: Number(values.places),
        startsAt: isLocked ? slot.startsAt : toInstant(values.date, values.startTime),
        endsAt: isLocked ? slot.endsAt : toInstant(values.date, values.endTime),
        // A locked supplier is sent back as the slot holds it, whatever the form says.
        supplierId: isSupplierLocked ? (slot.supplier?.id ?? null) : values.supplierId || null,
      }
      return slot ? updateSlot(slot.id, body) : createSlot(body)
    },
    onSuccess: () => {
      toast.success(
        slot ? t('adminParticipation.form.updated') : t('adminParticipation.form.created'),
      )
      invalidateParticipation(queryClient)
      onClose()
    },
    onError: (error) => setRefusal(getParticipationRefusalMessage(error, t) ?? t('error.default')),
  })

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="max-h-[calc(100svh-2rem)] overflow-y-auto"
        data-testid="slot-form-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {slot ? t('adminParticipation.form.editTitle') : t('adminParticipation.form.newTitle')}
          </DialogTitle>
          <DialogDescription>{t('adminParticipation.form.description')}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form
            className="space-y-4"
            onSubmit={form.handleSubmit((values) => {
              setRefusal(null)
              mutation.mutate(values)
            })}
          >
            <FormField
              control={form.control}
              name="roleLabel"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('adminParticipation.form.roleLabel')}</FormLabel>
                  <FormControl>
                    <Input data-testid="slot-form-role" maxLength={MAX_LABEL_LENGTH} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="date"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('adminParticipation.form.date')}</FormLabel>
                  <FormControl>
                    <Input
                      type="date"
                      data-testid="slot-form-date"
                      disabled={isLocked}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="grid grid-cols-2 gap-3">
              <FormField
                control={form.control}
                name="startTime"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('adminParticipation.form.startTime')}</FormLabel>
                    <FormControl>
                      <Input
                        type="time"
                        data-testid="slot-form-start"
                        disabled={isLocked}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="endTime"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('adminParticipation.form.endTime')}</FormLabel>
                    <FormControl>
                      <Input
                        type="time"
                        data-testid="slot-form-end"
                        disabled={isLocked}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            {isLocked ? (
              <p className="text-base text-muted-foreground" data-testid="slot-form-locked">
                {t('adminParticipation.form.locked')}
              </p>
            ) : null}
            <FormField
              control={form.control}
              name="places"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('adminParticipation.form.places')}</FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      min={1}
                      max={MAX_PLACES}
                      className="w-32"
                      data-testid="slot-form-places"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="supplierId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('adminParticipation.form.supplier')}</FormLabel>
                  <FormControl>
                    <NativeSelect
                      data-testid="slot-form-supplier"
                      disabled={suppliers.isPending || isSupplierLocked}
                      {...field}
                    >
                      <option value="">{t('adminParticipation.form.noSupplier')}</option>
                      {supplierOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.isArchived
                            ? t('adminParticipation.form.supplierArchived', { name: option.name })
                            : option.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormControl>
                  {isSupplierLocked ? (
                    <p
                      className="text-base text-muted-foreground"
                      data-testid="slot-form-supplier-locked"
                    >
                      {t('adminParticipation.form.supplierLocked')}
                    </p>
                  ) : null}
                  <FormMessage />
                </FormItem>
              )}
            />

            {refusal ? (
              <p className="text-base text-destructive" data-testid="slot-form-error">
                {refusal}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                data-testid="slot-form-cancel"
                onClick={onClose}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" data-testid="slot-form-submit" disabled={mutation.isPending}>
                {slot ? t('adminParticipation.form.save') : t('adminParticipation.form.create')}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}

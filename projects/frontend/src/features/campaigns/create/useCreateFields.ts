import type { Dispatch, SetStateAction } from 'react'
import { useRef, useState } from 'react'
import { MAX_IMAGE_BYTES } from '../../../lib/backend'
import type { CreateField, CreateFieldErrors } from './validation'
import { requiredCreateFieldErrors } from './validation'

export interface CreateFieldsState {
  title: string
  setTitle: (value: string) => void
  imageFile: File | null
  setImageFile: (file: File | null) => void
  description: string
  setDescription: (value: string) => void
  category: string
  setCategory: (value: string) => void
  goal: string
  setGoal: (value: string) => void
  hardCap: string
  setHardCap: (value: string) => void
  startsAt: string
  setStartsAt: (value: string) => void
  deadline: string
  setDeadline: (value: string) => void
  fieldErrors: CreateFieldErrors
}

interface CreateFieldsControls {
  state: CreateFieldsState
  setDefaultDeadline: (value: string) => void
  setFieldErrors: Dispatch<SetStateAction<CreateFieldErrors>>
  requiredErrors: () => CreateFieldErrors
}

function coverSelection(file: File | null): { file: File | null; message: string | null } {
  return file !== null && file.size > MAX_IMAGE_BYTES
    ? { file: null, message: 'Cover images must be 5 MiB or smaller.' }
    : { file, message: null }
}

function withoutField(current: CreateFieldErrors, field: CreateField): CreateFieldErrors {
  if (current[field] === undefined) return current
  return { ...current, [field]: undefined }
}

/**
 * Own the create-campaign field values, per-field errors, and cover size check.
 *
 * @returns Field state, setters that clear their error, and validation controls.
 */
export function useCreateFields(): CreateFieldsControls {
  const [title, setTitleValue] = useState('')
  const [imageFile, setImageFileValue] = useState<File | null>(null)
  const [description, setDescriptionValue] = useState('')
  const [category, setCategory] = useState('')
  const [goal, setGoalValue] = useState('')
  const [hardCap, setHardCapValue] = useState('')
  const [startsAt, setStartsAtValue] = useState('')
  const [deadline, setDeadlineValue] = useState('')
  const [fieldErrors, setFieldErrors] = useState<CreateFieldErrors>({})
  const deadlineEdited = useRef(false)

  const clearFieldError = (field: CreateField): void => {
    setFieldErrors((current) => withoutField(current, field))
  }
  const setTitle = (value: string): void => {
    setTitleValue(value)
    clearFieldError('title')
  }
  const setDescription = (value: string): void => {
    setDescriptionValue(value)
    clearFieldError('description')
  }
  const setGoal = (value: string): void => {
    setGoalValue(value)
    clearFieldError('goal')
  }
  const setHardCap = (value: string): void => {
    setHardCapValue(value)
    clearFieldError('hardCap')
  }
  const setStartsAt = (value: string): void => {
    setStartsAtValue(value)
    clearFieldError('startsAt')
  }
  const setDeadline = (value: string): void => {
    deadlineEdited.current = true
    setDeadlineValue(value)
    clearFieldError('deadline')
  }
  const setDefaultDeadline = (value: string): void => {
    if (deadlineEdited.current) return
    setDeadlineValue(value)
    clearFieldError('deadline')
  }
  const setImageFile = (file: File | null): void => {
    const { file: selected, message } = coverSelection(file)
    setImageFileValue(selected)
    if (message === null) clearFieldError('cover')
    else setFieldErrors((current) => ({ ...current, cover: message }))
  }
  const requiredErrors = (): CreateFieldErrors => {
    const errors = requiredCreateFieldErrors({ title, description, goal, deadline })
    if (imageFile === null) errors.cover = 'Cover image is required.'
    return errors
  }

  return {
    state: {
      title,
      setTitle,
      imageFile,
      setImageFile,
      description,
      setDescription,
      category,
      setCategory,
      goal,
      setGoal,
      hardCap,
      setHardCap,
      startsAt,
      setStartsAt,
      deadline,
      setDeadline,
      fieldErrors,
    },
    setDefaultDeadline,
    setFieldErrors,
    requiredErrors,
  }
}

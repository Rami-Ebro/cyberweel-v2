type FieldConstraints = { type?: string; min?: string; max?: string; minLength?: number; maxLength?: number };
type Validity = Pick<ValidityState, "valueMissing" | "typeMismatch" | "badInput" | "rangeUnderflow" | "rangeOverflow" | "tooShort" | "tooLong" | "stepMismatch" | "patternMismatch">;

/** Use app language rather than the browser/OS locale for native constraint messages. */
export function fieldValidationMessage(validity: Validity, constraints: FieldConstraints, arabic: boolean) {
  const message = (ar: string, en: string) => arabic ? ar : en;
  if (validity.valueMissing) return message("يرجى تعبئة هذا الحقل.", "Please complete this field.");
  if (validity.typeMismatch) return constraints.type === "email"
    ? message("يرجى إدخال بريد إلكتروني صحيح.", "Please enter a valid email address.")
    : message("يرجى إدخال رابط صحيح.", "Please enter a valid URL.");
  if (validity.badInput) return message("يرجى إدخال رقم صحيح.", "Please enter a valid number.");
  if (validity.rangeUnderflow) return message(`يجب ألا تقل القيمة عن ${constraints.min}.`, `Enter a value of at least ${constraints.min}.`);
  if (validity.rangeOverflow) return message(`يجب ألا تزيد القيمة عن ${constraints.max}.`, `Enter a value no greater than ${constraints.max}.`);
  if (validity.tooShort) return message(`أدخل ${constraints.minLength} حرفًا على الأقل.`, `Enter at least ${constraints.minLength} characters.`);
  if (validity.tooLong) return message(`أدخل ${constraints.maxLength} حرفًا على الأكثر.`, `Enter no more than ${constraints.maxLength} characters.`);
  if (validity.stepMismatch) return message("يرجى إدخال قيمة رقمية صحيحة ضمن النطاق المطلوب.", "Enter a valid number using the required increment.");
  if (validity.patternMismatch) return message("يرجى إدخال البيانات بالتنسيق المطلوب.", "Please enter the information in the required format.");
  return "";
}

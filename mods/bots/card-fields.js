const withLabels = (labels) => labels.map((label) => ({ value: label.toLowerCase().replace(" ", "-"), label }));

export const cardFields = [
  { field: "priority", label: "Priority", choices: withLabels(["Urgent", "High", "Medium", "Low"]) },
  { field: "type", label: "Type", choices: withLabels(["Bug", "Feature", "Improvement", "Task", "Discovery", "Tech debt"]) },
];

const choicesOf = (field) => cardFields.find((candidate) => candidate.field === field)?.choices ?? [];

export const labelOf = (field, value) => choicesOf(field).find((choice) => choice.value === value)?.label ?? value;

export const markFields = ["project", ...cardFields.map(({ field }) => field)];

export const marksOf = (task) => markFields.filter((field) => task[field]).map((field) => labelOf(field, task[field]));

export function refuseUnknownValues(values) {
  for (const { field, choices } of cardFields) {
    if (values[field] && !choices.some(({ value }) => value === values[field])) throw new Error(`${values[field]} is not a ${field}. Use ${choices.map(({ value }) => value).join(", ")}`);
  }
}

export const valuesInSql = cardFields.flatMap(({ field, choices }) => choices.map(({ value, label }, position) => `('${field}', '${value}', '${label}', ${position})`)).join(", ");

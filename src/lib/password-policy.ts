export interface PasswordRuleResult {
  id: string;
  label: string;
  passed: boolean;
}

export interface PasswordValidationResult {
  valid: boolean;
  score: number;
  strengthLabel: "Weak" | "Fair" | "Strong" | "Very Strong";
  rules: PasswordRuleResult[];
  firstError: string | null;
}

/**
 * Evaluates a password against enterprise high-security requirements:
 * - 8 to 128 characters
 * - At least 1 uppercase letter (A-Z)
 * - At least 1 lowercase letter (a-z)
 * - At least 1 numeric digit (0-9)
 * - At least 1 special symbol (!@#$%^&* etc.)
 * - No whitespace
 */
export function validateHighSecurityPassword(password: string): PasswordValidationResult {
  const pwd = typeof password === "string" ? password : "";

  const rules: PasswordRuleResult[] = [
    {
      id: "minLength",
      label: "At least 8 characters long",
      passed: pwd.length >= 8 && pwd.length <= 128,
    },
    {
      id: "uppercase",
      label: "At least 1 uppercase (capital) letter (A–Z)",
      passed: /[A-Z]/.test(pwd),
    },
    {
      id: "lowercase",
      label: "At least 1 lowercase letter (a–z)",
      passed: /[a-z]/.test(pwd),
    },
    {
      id: "number",
      label: "At least 1 numeric digit (0–9)",
      passed: /[0-9]/.test(pwd),
    },
    {
      id: "symbol",
      label: "At least 1 special symbol (!@#$%^&* etc.)",
      passed: /[^A-Za-z0-9\s]/.test(pwd),
    },
    {
      id: "noSpaces",
      label: "No spaces or whitespace characters",
      passed: pwd.length > 0 && !/\s/.test(pwd),
    },
  ];

  const passedCount = rules.filter((r) => r.passed).length;
  const firstFailed = rules.find((r) => !r.passed) || null;
  const valid = passedCount === rules.length;

  let strengthLabel: PasswordValidationResult["strengthLabel"] = "Weak";
  if (valid && pwd.length >= 12) {
    strengthLabel = "Very Strong";
  } else if (valid) {
    strengthLabel = "Strong";
  } else if (passedCount >= 4) {
    strengthLabel = "Fair";
  }

  return {
    valid,
    score: Math.round((passedCount / rules.length) * 100),
    strengthLabel,
    rules,
    firstError: firstFailed ? `Password requirement not met: ${firstFailed.label}` : null,
  };
}

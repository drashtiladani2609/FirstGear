// ============================================================================
// Invoice payment rules shared by payment creation, invoice lists and printing.
// All amounts are integer paise. The rule is based on the invoice total:
//   due <= 50% of total  -> the full remaining balance is required
//   due  > 50% of total  -> partial payment is allowed, but the new payment
//                           must be at least 50% of the invoice total
// ============================================================================

const FULL_REMAINING_REQUIRED = 'FULL_REMAINING_REQUIRED';
const MINIMUM_50_PERCENT_OF_TOTAL = 'MINIMUM_50_PERCENT_OF_TOTAL';
const PAID = 'PAID';

function getPaymentRequirement(totalPaise, paidPaise) {
  const total = Number(totalPaise);
  const paid = Number(paidPaise);
  const balance = total - paid;

  if (balance <= 0) {
    return {
      balance_paise: balance,
      minimum_payment_paise: 0,
      payment_rule: PAID,
      fully_paid: true,
    };
  }

  // Integer comparison avoids floating-point errors at the exact 50% boundary.
  const fullRemainingRequired = balance * 2 <= total;
  const minimumPayment = fullRemainingRequired ? balance : Math.ceil(total / 2);
  return {
    balance_paise: balance,
    minimum_payment_paise: minimumPayment,
    payment_rule: fullRemainingRequired ? FULL_REMAINING_REQUIRED : MINIMUM_50_PERCENT_OF_TOTAL,
    fully_paid: false,
  };
}

module.exports = {
  FULL_REMAINING_REQUIRED,
  MINIMUM_50_PERCENT_OF_TOTAL,
  PAID,
  getPaymentRequirement,
};

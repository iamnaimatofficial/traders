const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const withPaisa = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatRupees = (amount) => `Rs ${(Number.isInteger(amount) ? whole : withPaisa).format(amount)}`;

// Added up in whole paisa: 0.1 + 0.2 is not 0.3 to a computer.
const paisa = (amount) => Math.round(amount * 100);

export const multiply = (amount, quantity) => (paisa(amount) * quantity) / 100;

export const add = (amounts) => amounts.reduce((sum, amount) => sum + paisa(amount), 0) / 100;

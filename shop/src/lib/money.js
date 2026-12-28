const rupees = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export const formatRupees = (amount) => `Rs ${rupees.format(amount)}`;

// Going to any other page closes the cart panel.
export default function NoPanel() {
  return null;
}

export const generateStaticParams = () => [{ rest: ['products'] }];

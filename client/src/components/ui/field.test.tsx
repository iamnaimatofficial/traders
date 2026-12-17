import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Field, Input } from './field';

describe('Field required marking', () => {
  it('draws an asterisk beside a required field’s label by default', () => {
    const { container } = render(<Field label="Name" required>{(props) => <Input {...props} />}</Field>);

    expect(container.querySelector('span[aria-hidden]')).toHaveTextContent('*');
    expect(screen.getByLabelText('Name')).toBeRequired();
  });

  it('can leave the asterisk off while still telling the control it is required', () => {
    const { container } = render(
      <Field label="Name" required requiredMark={false}>
        {(props) => <Input {...props} />}
      </Field>,
    );

    expect(container.querySelector('span[aria-hidden]')).toBeNull();
    // A screen reader is told either way: the mark is only for the eye.
    expect(screen.getByLabelText('Name')).toBeRequired();
  });

  it('draws nothing for a field that is not required', () => {
    const { container } = render(<Field label="Nickname">{(props) => <Input {...props} />}</Field>);

    expect(container.querySelector('span[aria-hidden]')).toBeNull();
    expect(screen.getByLabelText('Nickname')).not.toBeRequired();
  });
});

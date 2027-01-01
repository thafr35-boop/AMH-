import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';

/**
 * Detects whether a keyboard event belongs to an active IME composition
 * (Samsung Keyboard / Gboard / SwiftKey Arabic predictive buffer).
 */
export function isImeComposingKeyEvent(
  e: Pick<React.KeyboardEvent<HTMLElement>, 'nativeEvent' | 'keyCode'>
): boolean {
  const native = e.nativeEvent as KeyboardEvent | undefined;
  return Boolean(native?.isComposing || e.keyCode === 229 || native?.keyCode === 229);
}

type ImeSafeInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
};

/**
 * Samsung/Android WebView safe controlled text input.
 * Buffers the DOM value during active Arabic IME composition so pressing Space
 * never drops or deletes the composing word on synchronous React re-renders.
 */
export const ImeSafeInput = forwardRef<HTMLInputElement, ImeSafeInputProps>(function ImeSafeInput(
  {
    value,
    onChange,
    onCompositionStart,
    onCompositionEnd,
    onKeyDown,
    autoComplete = 'off',
    autoCorrect = 'off',
    autoCapitalize = 'none',
    spellCheck = false,
    ...rest
  },
  forwardedRef
) {
  const innerRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef(false);
  const lastPropValueRef = useRef(value);
  const [localValue, setLocalValue] = useState(value);

  useImperativeHandle(forwardedRef, () => innerRef.current as HTMLInputElement);

  useEffect(() => {
    if (value !== lastPropValueRef.current) {
      lastPropValueRef.current = value;
      if (!composingRef.current) {
        setLocalValue(value);
      }
    }
  }, [value]);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const next = e.target.value;
      setLocalValue(next);
      // Do not fight active Samsung/Android IME composition with synchronous parent re-renders
      if (!composingRef.current) {
        lastPropValueRef.current = next;
        onChange(e);
      }
    },
    [onChange]
  );

  const handleCompositionStart = useCallback(
    (e: React.CompositionEvent<HTMLInputElement>) => {
      composingRef.current = true;
      onCompositionStart?.(e);
    },
    [onCompositionStart]
  );

  const handleCompositionEnd = useCallback(
    (e: React.CompositionEvent<HTMLInputElement>) => {
      composingRef.current = false;
      const finalVal = e.currentTarget.value;
      setLocalValue(finalVal);
      if (finalVal !== lastPropValueRef.current) {
        lastPropValueRef.current = finalVal;
        const syntheticEvent = {
          ...e,
          target: e.currentTarget,
          currentTarget: e.currentTarget,
        } as unknown as React.ChangeEvent<HTMLInputElement>;
        onChange(syntheticEvent);
      }
      onCompositionEnd?.(e);
    },
    [onChange, onCompositionEnd]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (isImeComposingKeyEvent(e) && e.key !== 'Escape') {
        return;
      }
      onKeyDown?.(e);
    },
    [onKeyDown]
  );

  return (
    <input
      ref={innerRef}
      value={localValue}
      onChange={handleChange}
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
      onKeyDown={handleKeyDown}
      autoComplete={autoComplete}
      autoCorrect={autoCorrect}
      autoCapitalize={autoCapitalize}
      spellCheck={spellCheck}
      {...rest}
    />
  );
});

type ImeSafeTextareaProps = Omit<
  React.TextareaHTMLAttributes<HTMLTextAreaElement>,
  'value' | 'onChange'
> & {
  value: string;
  onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
};

/**
 * Samsung/Android WebView safe controlled textarea.
 * Protects Arabic composing words from being erased on Space press during IME input.
 */
export const ImeSafeTextarea = forwardRef<HTMLTextAreaElement, ImeSafeTextareaProps>(
  function ImeSafeTextarea(
    {
      value,
      onChange,
      onCompositionStart,
      onCompositionEnd,
      onKeyDown,
      autoComplete = 'off',
      autoCorrect = 'off',
      autoCapitalize = 'none',
      spellCheck = false,
      ...rest
    },
    forwardedRef
  ) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);
    const composingRef = useRef(false);
    const lastPropValueRef = useRef(value);
    const [localValue, setLocalValue] = useState(value);

    useImperativeHandle(forwardedRef, () => innerRef.current as HTMLTextAreaElement);

    useEffect(() => {
      if (value !== lastPropValueRef.current) {
        lastPropValueRef.current = value;
        if (!composingRef.current) {
          setLocalValue(value);
        }
      }
    }, [value]);

    const handleChange = useCallback(
      (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        const next = e.target.value;
        setLocalValue(next);
        if (!composingRef.current) {
          lastPropValueRef.current = next;
          onChange(e);
        }
      },
      [onChange]
    );

    const handleCompositionStart = useCallback(
      (e: React.CompositionEvent<HTMLTextAreaElement>) => {
        composingRef.current = true;
        onCompositionStart?.(e);
      },
      [onCompositionStart]
    );

    const handleCompositionEnd = useCallback(
      (e: React.CompositionEvent<HTMLTextAreaElement>) => {
        composingRef.current = false;
        const finalVal = e.currentTarget.value;
        setLocalValue(finalVal);
        if (finalVal !== lastPropValueRef.current) {
          lastPropValueRef.current = finalVal;
          const syntheticEvent = {
            ...e,
            target: e.currentTarget,
            currentTarget: e.currentTarget,
          } as unknown as React.ChangeEvent<HTMLTextAreaElement>;
          onChange(syntheticEvent);
        }
        onCompositionEnd?.(e);
      },
      [onChange, onCompositionEnd]
    );

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (isImeComposingKeyEvent(e) && e.key !== 'Escape') {
          return;
        }
        onKeyDown?.(e);
      },
      [onKeyDown]
    );

    return (
      <textarea
        ref={innerRef}
        value={localValue}
        onChange={handleChange}
        onCompositionStart={handleCompositionStart}
        onCompositionEnd={handleCompositionEnd}
        onKeyDown={handleKeyDown}
        autoComplete={autoComplete}
        autoCorrect={autoCorrect}
        autoCapitalize={autoCapitalize}
        spellCheck={spellCheck}
        {...rest}
      />
    );
  }
);

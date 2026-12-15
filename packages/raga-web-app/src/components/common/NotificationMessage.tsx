import { Button, type ButtonProps } from "@adahiya/raga-design-system";
import type * as React from "react";

interface NotificationMessageProps {
  message: string;
  action: {
    icon: React.JSX.Element;
    text: string;
    onClick: () => void;
    variant?: ButtonProps["variant"];
  };
}

export default function NotificationMessage({ message, action }: NotificationMessageProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <span>{message}</span>
      <div>
        <Button size="sm" variant={action.variant ?? "secondary"} onClick={action.onClick}>
          {action.icon}
          {action.text}
        </Button>
      </div>
    </div>
  );
}

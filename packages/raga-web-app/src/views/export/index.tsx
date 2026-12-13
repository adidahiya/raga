import { Card, type CardProps } from "@adahiya/raga-design-system";
import classNames from "classnames";
import React from "react";

import styles from "./exportView.module.scss";
import { Input } from "./input";
import { Output } from "./output";
import { Transform } from "./transform";

export default function ExportView() {
  return (
    <div
      className={classNames(
        "flex h-full w-full flex-nowrap items-start justify-start gap-[5px]",
        styles.export,
      )}
    >
      <ExportColumn title="Input library">
        <Input />
      </ExportColumn>

      <ExportColumn>
        <Transform />
      </ExportColumn>

      <ExportColumn title="Export target">
        <Output />
      </ExportColumn>
    </div>
  );
}
ExportView.displayName = "ExportView";

interface ExportColumnProps extends Omit<CardProps, "title"> {
  children: React.ReactNode;
  title?: React.ReactNode;
}

function ExportColumn({ children, title, className, ...props }: ExportColumnProps) {
  return (
    <Card className={classNames(styles.exportColumn, className)} {...props}>
      <div className="flex h-full flex-col gap-3">
        {title && <span className="text-body font-medium text-text-primary">{title}</span>}
        {children}
      </div>
    </Card>
  );
}

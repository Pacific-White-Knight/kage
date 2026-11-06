import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Carousel } from './Carousel';

export const Row = ({
  title,
  count,
  to,
  gapClass,
  children,
}: {
  title: string;
  count?: string | number;
  to?: string;
  gapClass?: string;
  children: ReactNode;
}) => (
  <Carousel
    title={title}
    count={count}
    gapClass={gapClass}
    actions={to ? <Link to={to} className="text-[13px]">View all</Link> : null}
  >
    {children}
  </Carousel>
);

import * as React from 'react';
import {
  AlertTriangle,
  Book,
  Car,
  Check,
  Clapperboard,
  Coffee,
  CreditCard,
  FileText,
  Gift,
  Heart,
  HelpCircle,
  Home,
  LayoutGrid,
  Monitor,
  Minus,
  Pencil,
  Plane,
  Plus,
  Receipt,
  ShoppingBag,
  Smartphone,
  Trash2,
  TrendingDown,
  TrendingUp,
  Utensils,
  Wallet,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';

const ICONS = {
  AlertTriangle,
  Book,
  Car,
  Check,
  Clapperboard,
  Coffee,
  CreditCard,
  FileText,
  Gift,
  Heart,
  HelpCircle,
  Home,
  LayoutGrid,
  Monitor,
  Minus,
  Pencil,
  Plane,
  Plus,
  Receipt,
  ShoppingBag,
  Smartphone,
  Trash2,
  TrendingDown,
  TrendingUp,
  Utensils,
  Wallet,
  X,
  Zap,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function getIcon(name: string, size: number = 20) {
  const Icon = ICONS[name as IconName] as React.ElementType | undefined;
  if (!Icon) return <HelpCircle size={size} />;
  return <Icon size={size} />;
}

export const AVAILABLE_ICONS = [
  'Utensils', 'Car', 'ShoppingBag', 'Receipt', 'Clapperboard', 'Wallet', 
  'Home', 'Coffee', 'Gift', 'Heart', 'Plane', 'Book', 'Monitor', 'Smartphone'
];

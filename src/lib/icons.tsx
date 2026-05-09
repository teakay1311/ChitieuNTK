import * as React from 'react';
import * as LucideIcons from 'lucide-react';

export type IconName = keyof typeof LucideIcons;

export function getIcon(name: string, size: number = 20) {
  const Icon = LucideIcons[name as IconName] as React.ElementType;
  if (!Icon) return <LucideIcons.HelpCircle size={size} />;
  return <Icon size={size} />;
}

export const AVAILABLE_ICONS = [
  'Utensils', 'Car', 'ShoppingBag', 'Receipt', 'Clapperboard', 'Wallet', 
  'Home', 'Coffee', 'Gift', 'Heart', 'Plane', 'Book', 'Monitor', 'Smartphone'
];

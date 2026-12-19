"use client";

import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { getItems, addItem, generateBarcode, generateSKU } from '@/lib/store';
import { Item } from '@/lib/types';
import { BarcodeGenerator } from '@/components/BarcodeGenerator';
import { toast } from 'sonner';
import {
  Plus,
  Search,
  Printer,
  Settings,
  RefreshCw,
} from 'lucide-react';

const CATEGORIES = [
  'Sarees',
  'Suits',
  'Lehengas',
  'Kurtis',
  'Dress Materials',
  'Blouses',
  'Dupattas',
  'Accessories',
  'Jewellery',
  'Other',
];

const UNITS = ['pcs', 'sets', 'pairs', 'meters', 'kg'];

interface ItemFormData {
  name: string;
  category: string;
  purchasePrice: string;
  sellingPrice: string;
  stock: string;
  minStock: string;
  unit: string;
  description: string;
  barcode: string;
  sku: string;
}

const initialFormData: ItemFormData = {
  name: '',
  category: '',
  purchasePrice: '',
  sellingPrice: '',
  stock: '',
  minStock: '5',
  unit: 'pcs',
  description: '',
  barcode: '',
  sku: '',
};

type JSPMModule = typeof import('jsprintmanager');
type ConnectionState = 'connecting' | 'open' | 'closed' | 'blocked';

async function loadJSPM(): Promise<JSPMModule> {
  const mod = await import('jsprintmanager');
  const defaultExport = (mod as unknown as { default?: JSPMModule }).default;
  return defaultExport && 'JSPrintManager' in defaultExport ? defaultExport : mod;
}

function parseMm(value: string, fallback: number): number {
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export default function BarcodesPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [search, setSearch] = useState('');
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [formData, setFormData] = useState<ItemFormData>(initialFormData);
  const [showSettings, setShowSettings] = useState(false);

  // 2-up 38x25mm defaults with 0mm gaps
  const [labelWidth, setLabelWidth] = useState('38');
  const [labelHeight, setLabelHeight] = useState('25');
  const [labelColumns, setLabelColumns] = useState('2');
  const [labelGap, setLabelGap] = useState('0');       // Horizontal gap between columns (mm)
  const [labelRowGap, setLabelRowGap] = useState('0'); // Vertical gap between rows (mm)
  const [labelOffsetX, setLabelOffsetX] = useState('0'); // Horizontal shift calibration (mm)
  const [labelOffsetY, setLabelOffsetY] = useState('0'); // Vertical shift calibration (mm)

  const [jspmStatus, setJspmStatus] = useState<ConnectionState>('connecting');
  const [printers, setPrinters] = useState<string[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState('');
  const [isPrinting, setIsPrinting] = useState(false);

  const syncJSPMState = useCallback(async () => {
    try {
      const JSPM = await loadJSPM();
      const wsStatus = JSPM.JSPrintManager.websocket_status;

      if (wsStatus === JSPM.WSStatus.Open) {
        setJspmStatus('open');
        const list = (await JSPM.JSPrintManager.getPrinters()) as string[];
        const validPrinters = Array.isArray(list) ? list : [];
        setPrinters(validPrinters);

        const savedPrinter = localStorage.getItem('barcodePrinter');
        setSelectedPrinter((current) => {
          if (current && validPrinters.includes(current)) return current;
          if (savedPrinter && validPrinters.includes(savedPrinter)) return savedPrinter;
          return validPrinters[0] || '';
        });
      } else if (wsStatus === JSPM.WSStatus.Blocked) {
        setJspmStatus('blocked');
      } else if (wsStatus === JSPM.WSStatus.Closed) {
        setJspmStatus('closed');
      } else {
        setJspmStatus('connecting');
      }
    } catch (err) {
      console.error('JSPrintManager status check failed:', err);
      setJspmStatus('closed');
    }
  }, []);

  const connectJSPM = useCallback(async () => {
    setJspmStatus('connecting');
    try {
      const JSPM = await loadJSPM();
      JSPM.JSPrintManager.auto_reconnect = true;

      if (
        !JSPM.JSPrintManager.WS ||
        JSPM.JSPrintManager.websocket_status === JSPM.WSStatus.Closed
      ) {
        JSPM.JSPrintManager.start();
      }

      if (JSPM.JSPrintManager.WS) {
        const previousHandler = JSPM.JSPrintManager.WS.onStatusChanged;
        JSPM.JSPrintManager.WS.onStatusChanged = () => {
          if (typeof previousHandler === 'function') {
            previousHandler();
          }
          void syncJSPMState();
        };
      }

      await syncJSPMState();
    } catch (err) {
      console.error('JSPrintManager init error:', err);
      setJspmStatus('closed');
    }
  }, [syncJSPMState]);

  useEffect(() => {
    async function loadItems() {
      const itemsData = await getItems();
      setItems(itemsData);
    }
    loadItems();

    const savedLabelWidth = localStorage.getItem('labelWidth');
    const savedLabelHeight = localStorage.getItem('labelHeight');
    const savedLabelColumns = localStorage.getItem('labelColumns');
    const savedLabelGap = localStorage.getItem('labelGap');
    const savedLabelRowGap = localStorage.getItem('labelRowGap');
    const savedLabelOffsetX = localStorage.getItem('labelOffsetX');
    const savedLabelOffsetY = localStorage.getItem('labelOffsetY');

    if (savedLabelWidth !== null) setLabelWidth(savedLabelWidth.replace('mm', ''));
    if (savedLabelHeight !== null) setLabelHeight(savedLabelHeight.replace('mm', ''));
    if (savedLabelColumns !== null) setLabelColumns(savedLabelColumns);
    if (savedLabelGap !== null) setLabelGap(savedLabelGap.replace('mm', ''));
    if (savedLabelRowGap !== null) setLabelRowGap(savedLabelRowGap.replace('mm', ''));
    if (savedLabelOffsetX !== null) setLabelOffsetX(savedLabelOffsetX.replace('mm', ''));
    if (savedLabelOffsetY !== null) setLabelOffsetY(savedLabelOffsetY.replace('mm', ''));

    void connectJSPM();
  }, [connectJSPM]);

  const filteredItems = items.filter(item =>
    item.name.toLowerCase().includes(search.toLowerCase()) ||
    item.sku.toLowerCase().includes(search.toLowerCase()) ||
    item.barcode.includes(search)
  );

  const handleToggleSelection = (itemId: string) => {
    setSelectedItems(prev => {
      const newSet = new Set(prev);
      if (newSet.has(itemId)) {
        newSet.delete(itemId);
      } else {
        newSet.add(itemId);
      }
      return newSet;
    });
  };

  const handleSelectAll = () => {
    if (selectedItems.size === filteredItems.length) {
      setSelectedItems(new Set());
    } else {
      setSelectedItems(new Set(filteredItems.map(item => item.id)));
    }
  };

  const handlePrintSelected = async () => {
    if (selectedItems.size === 0) {
      toast.error('Please select items to print');
      return;
    }

    setIsPrinting(true);
    try {
      const JSPM = await loadJSPM();
      const wsStatus = JSPM.JSPrintManager.websocket_status;

      if (wsStatus !== JSPM.WSStatus.Open) {
        const reason =
          wsStatus === JSPM.WSStatus.Blocked
            ? 'This website is blocked in JSPrintManager. Allow it in the JSPM tray app.'
            : 'JSPrintManager v7 is not connected. Open the JSPM v7 app on the laptop and allow Local Network Access in Chrome.';
        console.error('JSPM print blocked — websocket_status:', wsStatus);
        toast.error(reason);
        return;
      }

      if (!selectedPrinter) {
        toast.error('Please select your thermal barcode printer first');
        return;
      }

      const selectedItemsList = items.filter(item => selectedItems.has(item.id));
      const widthMm = Math.max(10, parseMm(labelWidth, 38));
      const heightMm = Math.max(10, parseMm(labelHeight, 25));
      const cols = Math.max(1, parseInt(labelColumns, 10) || 2);
      const colGapMm = Math.max(0, parseMm(labelGap, 0));
      const rowGapMm = Math.max(0, parseMm(labelRowGap, 0));
      const offsetXMm = parseMm(labelOffsetX, 0);
      const offsetYMm = parseMm(labelOffsetY, 0);

      const totalWidthMm = +(widthMm * cols + colGapMm * (cols - 1)).toFixed(2);
      const dotsPerMm = 8; // 203 DPI standard thermal printer
      const xOffsetDots = Math.round(offsetXMm * dotsPerMm);
      const yOffsetDots = Math.round(offsetYMm * dotsPerMm);
      const leftPadDots = 12;

      // Fit text cleanly within each column's dot width (Font "2" = 12 dots/char)
      const maxChars = Math.max(8, Math.floor((widthMm * dotsPerMm - leftPadDots * 2) / 12));

      const clean = (text: string, maxLen: number) =>
        text.replace(/"/g, "'").replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);

      let cmds = '';
      cmds += `SIZE ${totalWidthMm} mm, ${heightMm} mm\r\n`;
      cmds += `GAP ${rowGapMm} mm, 0 mm\r\n`;
      cmds += `OFFSET 0 mm\r\n`;
      cmds += `DIRECTION 1,0\r\n`;
      cmds += `REFERENCE 0,0\r\n`;
      if (rowGapMm > 0) {
        cmds += `SET TEAR ON\r\n`;
      }

      for (let i = 0; i < selectedItemsList.length; i += cols) {
        const rowItems = selectedItemsList.slice(i, i + cols);
        cmds += `CLS\r\n`;

        rowItems.forEach((item, colIndex) => {
          const colStartDots = Math.round(colIndex * (widthMm + colGapMm) * dotsPerMm);
          const x = Math.max(0, colStartDots + leftPadDots + xOffsetDots);

          const yBrand = Math.max(0, 10 + yOffsetDots);
          const yName = Math.max(0, 34 + yOffsetDots);
          const yPrice = Math.max(0, 58 + yOffsetDots);
          const yBarcode = Math.max(0, 86 + yOffsetDots);

          const name = clean(item.name, Math.min(20, maxChars));
          // Built-in TSPL fonts only support ASCII, so use Rs. instead of ₹
          const price = `Rs.${item.sellingPrice.toFixed(2)}`;
          const code = clean(item.barcode, 24);

          // Code 128C packs digits 2-per-symbol; alphanumeric needs 1-dot narrow bars past 8 chars
          const isNumericOnly = /^\d+$/.test(code);
          const narrowBar = isNumericOnly
            ? (code.length > 14 ? 1 : 2)
            : (code.length > 8 ? 1 : 2);

          cmds += `TEXT ${x},${yBrand},"2",0,1,1,"SONAKSHI BOUTIQUE"\r\n`;
          cmds += `TEXT ${x},${yName},"2",0,1,1,"${name}"\r\n`;
          cmds += `TEXT ${x},${yPrice},"2",0,1,1,"${price}"\r\n`;
          cmds += `BARCODE ${x},${yBarcode},"128",54,1,0,${narrowBar},${narrowBar},"${code}"\r\n`;
        });

        cmds += `PRINT 1,1\r\n`;
      }

      const cpj = new JSPM.ClientPrintJob();
      cpj.clientPrinter = new JSPM.InstalledPrinter(selectedPrinter);
      cpj.printerCommands = cmds;
      await cpj.sendToClient();

      toast.success(
        `Sent ${selectedItemsList.length} barcode label${selectedItemsList.length !== 1 ? 's' : ''} to ${selectedPrinter}`
      );
    } catch (err) {
      console.error('JSPrintManager barcode print error:', err);
      toast.error(
        err instanceof Error ? err.message : 'Failed to send barcodes to JSPrintManager'
      );
    } finally {
      setIsPrinting(false);
    }
  };

  const handleGenerateBarcode = () => {
    const barcode = generateBarcode();
    setFormData(prev => ({ ...prev, barcode }));
  };

  const handleGenerateSKU = () => {
    if (formData.category && formData.name) {
      const sku = generateSKU(formData.category, formData.name);
      setFormData(prev => ({ ...prev, sku }));
    } else {
      toast.error('Please enter category and name first');
    }
  };

  const handleSubmit = async (

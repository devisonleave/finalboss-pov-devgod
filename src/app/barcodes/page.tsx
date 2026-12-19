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

interface LabelConfig {
  width: string;
  height: string;
  columns: string;
  colGap: string;
  rowGap: string;
  offsetX: string;
  offsetY: string;
}

const LABEL_CONFIG_STORAGE_KEY = 'barcodeLabelConfig_v2';

// Calibrated defaults for 38x25mm 2-up die-cut roll (2mm col gap, 3mm row gap, 5mm left-clip fix)
const DEFAULT_LABEL_CONFIG: LabelConfig = {
  width: '38',
  height: '25',
  columns: '2',
  colGap: '2',
  rowGap: '3',
  offsetX: '5',
  offsetY: '0',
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
  const [copiesPerItem, setCopiesPerItem] = useState('1');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [formData, setFormData] = useState<ItemFormData>(initialFormData);
  const [showSettings, setShowSettings] = useState(false);

  const [labelWidth, setLabelWidth] = useState(DEFAULT_LABEL_CONFIG.width);
  const [labelHeight, setLabelHeight] = useState(DEFAULT_LABEL_CONFIG.height);
  const [labelColumns, setLabelColumns] = useState(DEFAULT_LABEL_CONFIG.columns);
  const [labelGap, setLabelGap] = useState(DEFAULT_LABEL_CONFIG.colGap);
  const [labelRowGap, setLabelRowGap] = useState(DEFAULT_LABEL_CONFIG.rowGap);
  const [labelOffsetX, setLabelOffsetX] = useState(DEFAULT_LABEL_CONFIG.offsetX);
  const [labelOffsetY, setLabelOffsetY] = useState(DEFAULT_LABEL_CONFIG.offsetY);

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

    try {
      const raw = localStorage.getItem(LABEL_CONFIG_STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<LabelConfig>;
        if (saved.width !== undefined) setLabelWidth(saved.width);
        if (saved.height !== undefined) setLabelHeight(saved.height);
        if (saved.columns !== undefined) setLabelColumns(saved.columns);
        if (saved.colGap !== undefined) setLabelGap(saved.colGap);
        if (saved.rowGap !== undefined) setLabelRowGap(saved.rowGap);
        if (saved.offsetX !== undefined) setLabelOffsetX(saved.offsetX);
        if (saved.offsetY !== undefined) setLabelOffsetY(saved.offsetY);
      }
    } catch {
      // Ignore malformed saved config and keep calibrated roll defaults
    }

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

  const copiesCount = Math.max(1, Math.min(100, parseInt(copiesPerItem, 10) || 1));
  const totalLabelsToPrint = selectedItems.size * copiesCount;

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
      const labelsToPrint: Item[] = [];
      for (const item of selectedItemsList) {
        for (let c = 0; c < copiesCount; c++) {
          labelsToPrint.push(item);
        }
      }

      const widthMm = Math.max(10, parseMm(labelWidth, 38));
      const heightMm = Math.max(10, parseMm(labelHeight, 25));
      const cols = Math.max(1, parseInt(labelColumns, 10) || 2);
      const colGapMm = Math.max(0, parseMm(labelGap, 2));
      const rowGapMm = Math.max(0, parseMm(labelRowGap, 3));
      const offsetXMm = parseMm(labelOffsetX, 5);
      const offsetYMm = parseMm(labelOffsetY, 0);

      const totalWidthMm = +(widthMm * cols + colGapMm * (cols - 1)).toFixed(2);
      const dotsPerMm = 8; // 203 DPI standard thermal printer
      const xOffsetDots = Math.round(offsetXMm * dotsPerMm);
      const yOffsetDots = Math.round(offsetYMm * dotsPerMm);
      const leftPadDots = 12;

      // Fit text cleanly within each 38mm column (Font "2" = 12 dots/char)
      const maxChars = Math.max(8, Math.floor((widthMm * dotsPerMm - leftPadDots * 2) / 12));

      const clean = (text: string, maxLen: number) =>
        text.replace(/"/g, "'").replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);

      let cmds = '';
      cmds += `SIZE ${totalWidthMm} mm, ${heightMm} mm\r\n`;
      cmds += `GAP ${rowGapMm} mm, 0 mm\r\n`;
      cmds += `OFFSET 0 mm\r\n`;
      cmds += `DIRECTION 1\r\n`;
      cmds += `REFERENCE 0,0\r\n`;
      if (rowGapMm > 0) {
        cmds += `SET TEAR ON\r\n`;
      }

      for (let i = 0; i < labelsToPrint.length; i += cols) {
        const rowItems = labelsToPrint.slice(i, i + cols);
        cmds += `CLS\r\n`;

        rowItems.forEach((item, colIndex) => {
          const colStartDots = Math.round(colIndex * (widthMm + colGapMm) * dotsPerMm);
          const x = Math.max(0, colStartDots + leftPadDots + xOffsetDots);

          const yBrand = Math.max(0, 10 + yOffsetDots);
          const yName = Math.max(0, 34 + yOffsetDots);
          const yPrice = Math.max(0, 58 + yOffsetDots);
          const yBarcode = Math.max(0, 86 + yOffsetDots);

          const name = clean(item.name, Math.min(18, maxChars));
          // Built-in TSPL fonts only support ASCII, so use Rs. instead of ₹
          const price = `Rs.${item.sellingPrice.toFixed(2)}`;
          const code = clean(item.barcode, 24);
          const isNumericOnly = /^\d+$/.test(code);
          const narrowBar = isNumericOnly
            ? (code.length > 12 ? 1 : 2)
            : (code.length > 8 ? 1 : 2);

          cmds += `TEXT ${x},${yBrand},"2",0,1,1,"SONAKSHI BOUTIQUE"\r\n`;
          cmds += `TEXT ${x},${yName},"2",0,1,1,"${name}"\r\n`;
          cmds += `TEXT ${x},${yPrice},"2",0,1,1,"${price}"\r\n`;
          cmds += `BARCODE ${x},${yBarcode},"128",56,1,0,${narrowBar},${narrowBar},"${code}"\r\n`;
        });

        cmds += `PRINT 1,1\r\n`;
      }

      const cpj = new JSPM.ClientPrintJob();
      cpj.clientPrinter = new JSPM.InstalledPrinter(selectedPrinter);
      cpj.printerCommands = cmds;
      await cpj.sendToClient();

      toast.success(
        `Sent ${labelsToPrint.length} barcode label${labelsToPrint.length !== 1 ? 's' : ''} to ${selectedPrinter}`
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.name || !formData.category || !formData.sellingPrice || !formData.barcode) {
      toast.error('Please fill in all required fields');
      return;
    }

    const existingBarcode = items.find(i => i.barcode === formData.barcode);
    if (existingBarcode) {
      toast.error('Barcode already exists');
      return;
    }

    const itemData: Item = {
      id: crypto.randomUUID(),
      name: formData.name,
      sku: formData.sku || generateSKU(formData.category, formData.name),
      barcode: formData.barcode,
      category: formData.category,
      purchasePrice: parseFloat(formData.purchasePrice) || 0,
      sellingPrice: parseFloat(formData.sellingPrice),
      stock: parseInt(formData.stock) || 0,
      minStock: parseInt(formData.minStock) || 5,
      unit: formData.unit,
      description: formData.description,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await addItem(itemData);
    const updatedItems = await getItems();
    setItems(updatedItems);
    toast.success('Item added successfully');

    setSelectedItems(new Set([itemData.id]));

    setIsDialogOpen(false);
    setFormData(initialFormData);
  };

  const handleSaveSettings = () => {
    const config: LabelConfig = {
      width: labelWidth,
      height: labelHeight,
      columns: labelColumns,
      colGap: labelGap,
      rowGap: labelRowGap,
      offsetX: labelOffsetX,
      offsetY: labelOffsetY,
    };
    localStorage.setItem(LABEL_CONFIG_STORAGE_KEY, JSON.stringify(config));
    setShowSettings(false);
    toast.success('Label print settings saved');
  };

  const handleResetSettings = () => {
    setLabelWidth(DEFAULT_LABEL_CONFIG.width);
    setLabelHeight(DEFAULT_LABEL_CONFIG.height);
    setLabelColumns(DEFAULT_LABEL_CONFIG.columns);
    setLabelGap(DEFAULT_LABEL_CONFIG.colGap);
    setLabelRowGap(DEFAULT_LABEL_CONFIG.rowGap);
    setLabelOffsetX(DEFAULT_LABEL_CONFIG.offsetX);
    setLabelOffsetY(DEFAULT_LABEL_CONFIG.offsetY);
    localStorage.setItem(LABEL_CONFIG_STORAGE_KEY, JSON.stringify(DEFAULT_LABEL_CONFIG));
    toast.success('Reset to 38×25mm 2-up roll defaults');
  };

  const previewCols = Math.max(1, parseInt(labelColumns, 10) || 2);
  const previewTotalWidth = +(
    Math.max(10, parseMm(labelWidth, 38)) * previewCols +
    Math.max(0, parseMm(labelGap, 2)) * (previewCols - 1)
  ).toFixed(1);
  const previewHeight = Math.max(10, parseMm(labelHeight, 25));
  const previewRowGap = Math.max(0, parseMm(labelRowGap, 3));

  const statusMeta: Record<ConnectionState, { label: string; dot: string }> = {
    open: { label: 'JSPM Ready', dot: 'bg-emerald-500' },
    connecting: { label: 'Connecting...', dot: 'bg-amber-400 animate-pulse' },
    blocked: { label: 'JSPM Blocked', dot: 'bg-red-500' },
    closed: { label: 'JSPM Disconnected', dot: 'bg-red-500' },
  };

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-bold text-white">Barcode Labels</h1>
          <p className="text-slate-400 mt-1">Generate and print barcode labels via JSPrintManager</p>
        </div>
        <div className="flex gap-3">
          <Dialog open={showSettings} onOpenChange={setShowSettings}>
            <DialogTrigger asChild>
              <Button variant="outline" className="border-slate-700 text-slate-300 hover:bg-slate-800">
                <Settings className="mr-2 h-4 w-4" />
                Label Settings
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md bg-slate-900 border-slate-800">
              <DialogHeader>
                <DialogTitle className="text-white">Barcode Label Configuration</DialogTitle>
              </DialogHeader>
              <div className="space-y-5 pt-4">
                <div>
                  <Label className="text-slate-300">Layout & Gaps</Label>
                  <div className="grid grid-cols-3 gap-3 mt-2">
                    <div>
                      <Label htmlFor="barcodeColumns" className="text-slate-400 text-xs">Columns</Label>
                      <Input
                        id="barcodeColumns"
                        type="number"
                        min="1"
                        value={labelColumns}
                        onChange={(e) => setLabelColumns(e.target.value)}
                        className="bg-slate-800 border-slate-600 text-white mt-1"
                        placeholder="2"
                      />
                    </div>
                    <div>
                      <Label htmlFor="barcodeGap" className="text-slate-400 text-xs">Col Gap (mm)</Label>
                      <Input
                        id="barcodeGap"
                        type="number"
                        step="0.5"
                        min="0"
                        value={labelGap}
                        onChange={(e) => setLabelGap(e.target.value)}
                        className="bg-slate-800 border-slate-600 text-white mt-1"
                        placeholder="2"
                      />
                    </div>
                    <div>
                      <Label htmlFor="barcodeRowGap" className="text-slate-400 text-xs">Row Gap (mm)</Label>
                      <Input
                        id="barcodeRowGap"
                        type="number"
                        step="0.5"
                        min="0"
                        value={labelRowGap}
                        onChange={(e) => setLabelRowGap(e.target.value)}
                        className="bg-slate-800 border-slate-600 text-white mt-1"
                        placeholder="3"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <Label className="text-slate-300">Single Label Size</Label>
                  <div className="grid grid-cols-2 gap-4 mt-2">
                    <div>
                      <Label htmlFor="barcodeWidth" className="text-slate-400 text-xs">Width (mm)</Label>
                      <Input
                        id="barcodeWidth"
                        type="number"
                        step="0.5"
                        min="10"
                        value={labelWidth}
                        onChange={(e) => setLabelWidth(e.target.value)}
                        className="bg-slate-800 border-slate-600 text-white mt-1"
                        placeholder="38"
                      />
                    </div>
                    <div>
                      <Label htmlFor="barcodeHeight" className="text-slate-400 text-xs">Height (mm)</Label>
                      <Input
                        id="barcodeHeight"
                        type="number"
                        step="0.5"
                        min="10"
                        value={labelHeight}
                        onChange={(e) => setLabelHeight(e.target.value)}
                        className="bg-slate-800 border-slate-600 text-white mt-1"
                        placeholder="25"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <Label className="text-slate-300">Alignment Offset (Fine-tune)</Label>
                  <div className="grid grid-cols-2 gap-4 mt-2">
                    <div>
                      <Label htmlFor="barcodeOffsetX" className="text-slate-400 text-xs">Shift X (mm)</Label>
                      <Input
                        id="barcodeOffsetX"
                        type="number"
                        step="0.5"
                        value={labelOffsetX}
                        onChange={(e) => setLabelOffsetX(e.target.value)}
                        className="bg-slate-800 border-slate-600 text-white mt-1"
                        placeholder="5"
                      />
                    </div>
                    <div>
                      <Label htmlFor="barcodeOffsetY" className="text-slate-400 text-xs">Shift Y (mm)</Label>
                      <Input
                        id="barcodeOffsetY"
                        type="number"
                        step="0.5"
                        value={labelOffsetY}
                        onChange={(e) => setLabelOffsetY(e.target.value)}
                        className="bg-slate-800 border-slate-600 text-white mt-1"
                        placeholder="0"
                      />
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 mt-2 font-mono">
                    TSPL: SIZE {previewTotalWidth} mm, {previewHeight} mm | GAP {previewRowGap} mm, 0 mm
                  </p>
                </div>

                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleResetSettings}
                    className="border-slate-700 text-slate-300"
                  >
                    Reset Defaults
                  </Button>
                  <Button
                    onClick={handleSaveSettings}
                    className="flex-1 bg-gradient-to-r from-amber-500 to-orange-500 text-slate-900 font-bold"
                  >
                    Save Settings
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <Dialog open={isDialogOpen} onOpenChange={(open) => {
            setIsDialogOpen(open);
            if (!open) {
              setFormData(initialFormData);
            }
          }}>
            <DialogTrigger asChild>
              <Button className="bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-900 font-semibold">
                <Plus className="mr-2 h-4 w-4" />
                Add New Item
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl bg-slate-900 border-slate-800">
              <DialogHeader>
                <DialogTitle className="text-white">Add New Item & Generate Barcode</DialogTitle>
              </DialogHeader>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label className="text-slate-300">Name *</Label>
                    <Input
                      value={formData.name}
                      onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                      className="bg-slate-800 border-slate-700 text-white"
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-slate-300">Category *</Label>
                    <Select
                      value={formData.category}
                      onValueChange={(value) => setFormData(prev => ({ ...prev, category: value }))}
                    >
                      <SelectTrigger className="bg-slate-800 border-slate-700 text-white">
                        <SelectValue placeholder="Select category" />
                      </SelectTrigger>
                      <SelectContent className="bg-slate-800 border-slate-700">
                        {CATEGORIES.map((cat) => (
                          <SelectItem key={cat} value={cat} className="text-white">{cat}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label className="text-slate-300">Barcode *</Label>
                    <div className="flex gap-2">
                      <Input
                        value={formData.barcode}
                        onChange={(e) => setFormData(prev => ({ ...prev, barcode: e.target.value }))}
                        className="bg-slate-800 border-slate-700 text-white font-mono"
                        required
                      />
                      <Button type="button" onClick={handleGenerateBarcode} variant="outline" className="border-slate-700">
                        Gen
                      </Button>
                    </div>
                  </div>
                  <div>
                    <Label className="text-slate-300">SKU</Label>
                    <div className="flex gap-2">
                      <Input
                        value={formData.sku}
                        onChange={(e) => setFormData(prev => ({ ...prev, sku: e.target.value }))}
                        className="bg-slate-800 border-slate-700 text-white font-mono"
                      />
                      <Button type="button" onClick={handleGenerateSKU} variant="outline" className="border-slate-700 text-xs">
                        Gen
                      </Button>
                    </div>
                  </div>
                </div>

                {formData.barcode && (
                  <div className="flex justify-center p-4 bg-white rounded-lg">
                    <BarcodeGenerator value={formData.barcode} height={60} />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label className="text-slate-300">Purchase Price (₹)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={formData.purchasePrice}
                      onChange={(e) => setFormData(prev => ({ ...prev, purchasePrice: e.target.value }))}
                      className="bg-slate-800 border-slate-700 text-white"
                    />
                  </div>
                  <div>
                    <Label className="text-slate-300">Selling Price (₹) *</Label>
                    <Input
                      type="number"
                      step="0.01"
                      value={formData.sellingPrice}
                      onChange={(e) => setFormData(prev => ({ ...prev, sellingPrice: e.target.value }))}
                      className="bg-slate-800 border-slate-700 text-white"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <Label className="text-slate-300">Stock</Label>
                    <Input
                      type="number"
                      value={formData.stock}
                      onChange={(e) => setFormData(prev => ({ ...prev, stock: e.target.value }))}
                      className="bg-slate-800 border-slate-700 text-white"
                    />
                  </div>
                  <div>
                    <Label className="text-slate-300">Min Stock Alert</Label>
                    <Input
                      type="number"
                      value={formData.minStock}
                      onChange={(e) => setFormData(prev => ({ ...prev, minStock: e.target.value }))}
                      className="bg-slate-800 border-slate-700 text-white"
                    />
                  </div>
                  <div>
                    <Label className="text-slate-300">Unit</Label>
                    <Select
                      value={formData.unit}
                      onValueChange={(value) => setFormData(prev => ({ ...prev, unit: value }))}
                    >
                      <SelectTrigger className="bg-slate-800 border-slate-700 text-white">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-slate-800 border-slate-700">
                        {UNITS.map((unit) => (
                          <SelectItem key={unit} value={unit} className="text-white">{unit}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div>
                  <Label className="text-slate-300">Description</Label>
                  <Input
                    value={formData.description}
                    onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                    className="bg-slate-800 border-slate-700 text-white"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-4">
                  <Button type="button" variant="outline" onClick={() => setIsDialogOpen(false)} className="border-slate-700">
                    Cancel
                  </Button>
                  <Button type="submit" className="bg-gradient-to-r from-amber-500 to-orange-500 text-slate-900">
                    Add Item & Generate Barcode
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2 bg-slate-900/50 border-slate-800">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <CardTitle className="text-white">Select Items</CardTitle>
                <div className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-xs text-slate-300">
                  <span className={`w-2 h-2 rounded-full ${statusMeta[jspmStatus].dot}`} />
                  <span>{statusMeta[jspmStatus].label}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={selectedPrinter}
                  onValueChange={(value) => {
                    setSelectedPrinter(value);
                    localStorage.setItem('barcodePrinter', value);
                  }}
                  disabled={jspmStatus !== 'open' || printers.length === 0}
                >
                  <SelectTrigger className="w-[200px] h-8 bg-slate-800 border-slate-700 text-white text-xs">
                    <SelectValue
                      placeholder={
                        jspmStatus === 'open'
                          ? 'Select barcode printer'
                          : statusMeta[jspmStatus].label
                      }
                    />
                  </SelectTrigger>
                  <SelectContent className="bg-slate-800 border-slate-700">
                    {printers.map((printer) => (
                      <SelectItem key={printer} value={printer} className="text-white text-xs">
                        {printer}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void connectJSPM()}
                  title="Reconnect JSPrintManager and refresh printers"
                  className="border-slate-700 text-slate-300 px-2"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSelectAll}
                  className="border-slate-700 text-slate-300"
                >
                  {selectedItems.size === filteredItems.length && filteredItems.length > 0
                    ? 'Deselect All'
                    : 'Select All'}
                </Button>

                <div className="flex items-center gap-1.5">
                  <Label htmlFor="copiesPerItem" className="text-xs text-slate-400 whitespace-nowrap">
                    Copies
                  </Label>
                  <Input
                    id="copiesPerItem"
                    type="number"
                    min="1"
                    max="100"
                    value={copiesPerItem}
                    onChange={(e) => setCopiesPerItem(e.target.value)}
                    className="w-14 h-8 bg-slate-800 border-slate-700 text-white text-xs px-2 text-center"
                  />
                </div>

                <Button
                  size="sm"
                  onClick={() => void handlePrintSelected()}
                  disabled={selectedItems.size === 0 || isPrinting}
                  className="bg-gradient-to-r from-amber-500 to-orange-500 text-slate-900"
                >
                  <Printer className="mr-2 h-4 w-4" />
                  {isPrinting ? 'Printing...' : `Print (${totalLabelsToPrint})`}
                </Button>
              </div>
            </div>
            <div className="relative mt-4">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
              <Input
                placeholder="Search items..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10 bg-slate-800 border-slate-700 text-white"
              />
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 max-h-[600px] overflow-y-auto">
              {filteredItems.length === 0 ? (
                <div className="text-center text-slate-500 py-8">
                  No items found
                </div>
              ) : (
                filteredItems.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => handleToggleSelection(item.id)}
                    className={`p-4 rounded-lg border cursor-pointer transition-all ${
                      selectedItems.has(item.id)
                        ? 'bg-amber-500/20 border-amber-500/50'
                        : 'bg-slate-800/50 border-slate-700 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex-1">
                        <p className="font-medium text-white">{item.name}</p>
                        <div className="flex gap-4 mt-1">
                          <p className="text-xs text-slate-400">SKU: {item.sku}</p>
                          <p className="text-xs text-slate-400 font-mono">Barcode: {item.barcode}</p>
                        </div>
                        <p className="text-sm text-amber-400 font-semibold mt-1">₹{item.sellingPrice.toFixed(2)}</p>
                      </div>
                      <div className={`w-5 h-5 rounded border-2 flex items-center justify-center ${
                        selectedItems.has(item.id)
                          ? 'bg-amber-500 border-amber-500'
                          : 'border-slate-600'
                      }`}>
                        {selectedItems.has(item.id) && (
                          <svg className="w-3 h-3 text-slate-900" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/50 border-slate-800">
          <CardHeader>
            <CardTitle className="text-white">Preview</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {selectedItems.size === 0 ? (
                <div className="text-center text-slate-500 py-12">
                  Select items to preview labels
                </div>
              ) : (
                <div className="space-y-4">
                  <p className="text-sm text-slate-400">
                    {selectedItems.size} item{selectedItems.size !== 1 ? 's' : ''} × {copiesCount} = {totalLabelsToPrint} label{totalLabelsToPrint !== 1 ? 's' : ''}
                  </p>
                  <div className="space-y-3 max-h-[500px] overflow-y-auto">
                    {items
                      .filter(item => selectedItems.has(item.id))
                      .slice(0, 5)
                      .map((item) => (
                        <div key={item.id} className="bg-white p-3 rounded-lg flex flex-col items-center">
                          <p className="text-[7pt] font-bold text-slate-900 text-center tracking-wide">
                            SONAKSHI BOUTIQUE
                          </p>
                          <p className="text-[8pt] font-semibold text-slate-900 text-center truncate max-w-full">
                            {item.name}
                          </p>
                          <p className="text-[10pt] font-bold text-slate-900 text-center mb-1">
                            ₹{item.sellingPrice.toFixed(2)}
                          </p>
                          <div className="flex justify-center w-full">
                            <BarcodeGenerator value={item.barcode} width={1.5} height={30} />
                          </div>
                        </div>
                      ))}
                    {selectedItems.size > 5 && (
                      <p className="text-xs text-slate-500 text-center">
                        +{selectedItems.size - 5} more...
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

import { useState } from "react";
import {
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  Globe,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { usePWAInstall } from "@/lib/pwaInstall";

export function DownloadApp() {
  const { canInstall, installed, install } = usePWAInstall();
  const [googleOpen, setGoogleOpen] = useState(false);

  if (installed) {
    return (
      <div className="flex items-center gap-3 py-3 text-foreground">
        <Check className="h-5 w-5 shrink-0" />
        <span>Coolerup is on your Home Screen</span>
      </div>
    );
  }

  const handleGoogleDownload = async () => {
    if (canInstall) {
      const outcome = await install();
      if (outcome === "accepted") return;
    }
    setGoogleOpen(true);
  };

  return (
    <div className="space-y-2.5">
      <Dialog open={googleOpen} onOpenChange={setGoogleOpen}>
        <Button
          type="button"
          variant="ghost"
          onClick={() => void handleGoogleDownload()}
          className="h-auto w-full justify-between gap-3 rounded-md border border-border px-4 py-4 text-foreground"
        >
          <span className="flex min-w-0 items-center gap-3 whitespace-normal text-left">
            <Download className="shrink-0" /> Download app from Google
          </span>
          <ChevronRight />
        </Button>
        <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-sm rounded-lg text-foreground">
          <DialogHeader className="pr-6 text-left">
            <img
              src="/icon-192x192.png"
              alt="Coolerup app icon"
              width={64}
              height={64}
              className="mb-3 h-16 w-16 rounded-lg"
            />
            <DialogTitle className="tracking-normal leading-snug">Coolerup from Google</DialogTitle>
            <DialogDescription>
              Install the Coolerup app straight from Google Chrome on Android, Chromebook, or
              computer.
            </DialogDescription>
          </DialogHeader>
          {canInstall && (
            <Button type="button" className="w-full" onClick={() => void handleGoogleDownload()}>
              <Download /> Install Coolerup
            </Button>
          )}
          <ol className="space-y-5 text-sm">
            <li className="flex gap-3">
              <Globe className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-semibold">1. Open Coolerup in Google Chrome</p>
                <p className="mt-1 break-words text-muted-foreground">
                  Go to coolerup.lovable.app in the Google Chrome browser.
                </p>
              </div>
            </li>
            <li className="flex gap-3">
              <MoreVertical className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-semibold">2. Open the Chrome menu</p>
                <p className="mt-1 text-muted-foreground">
                  Tap the three dots in the top corner on Android, or click the install icon in the
                  address bar on desktop.
                </p>
              </div>
            </li>
            <li className="flex gap-3">
              <Download className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-semibold">3. Tap Install app</p>
                <p className="mt-1 text-muted-foreground">
                  Choose “Install app” (or “Add to Home screen”), then tap Install to add Coolerup
                  to your device.
                </p>
              </div>
            </li>
          </ol>
          <Button asChild className="w-full">
            <a href="https://coolerup.lovable.app" target="_blank" rel="noopener noreferrer">
              <ExternalLink /> Open in Google Chrome
            </a>
          </Button>
        </DialogContent>
      </Dialog>

      <Dialog>
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className="h-auto w-full justify-between gap-3 rounded-md border border-border px-4 py-4 text-foreground"
          >
            <span className="flex min-w-0 items-center gap-3 whitespace-normal text-left">
              <Download className="shrink-0" /> Download app on iPhone
            </span>
            <ChevronRight />
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-sm rounded-lg text-foreground">
          <DialogHeader className="pr-6 text-left">
            <img
              src="/icons/icon-192.png"
              alt="Coolerup app icon"
              width={64}
              height={64}
              className="mb-3 h-16 w-16 rounded-lg"
            />
            <DialogTitle className="tracking-normal leading-snug">Coolerup for iPhone</DialogTitle>
            <DialogDescription>
              Add Coolerup to your Home Screen for free. No App Store download needed.
            </DialogDescription>
          </DialogHeader>
          <ol className="space-y-5 text-sm">
            <li className="flex gap-3">
              <Smartphone className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-semibold">1. Open Coolerup in Safari</p>
                <p className="mt-1 break-words text-muted-foreground">
                  Go to coolerup.lovable.app on your iPhone.
                </p>
              </div>
            </li>
            <li className="flex gap-3">
              <Share className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-semibold">2. Tap Share</p>
                <p className="mt-1 text-muted-foreground">
                  Look for the square with an upward arrow. It may be inside Safari’s menu.
                </p>
              </div>
            </li>
            <li className="flex gap-3">
              <PlusSquare className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <p className="font-semibold">3. Add to Home Screen</p>
                <p className="mt-1 text-muted-foreground">
                  Scroll down to “Add to Home Screen,” keep “Open as Web App” on if shown, then tap
                  Add.
                </p>
              </div>
            </li>
          </ol>
          <Button asChild className="w-full">
            <a href="https://coolerup.lovable.app" target="_blank" rel="noopener noreferrer">
              <ExternalLink /> Open Coolerup website
            </a>
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}

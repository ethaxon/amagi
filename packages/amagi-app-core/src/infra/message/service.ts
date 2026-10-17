import { toast } from "solid-sonner";
import { MessageLevel, type MessageLevel as MessageLevelValue } from "./core";

export type MessageToastOptions = Parameters<typeof toast.success>[1];

export class MessageService {
	show(
		level: MessageLevelValue,
		title: string,
		options?: MessageToastOptions,
	): void {
		switch (level) {
			case MessageLevel.Success:
				toast.success(title, options);
				return;
			case MessageLevel.Info:
				toast.info(title, options);
				return;
			case MessageLevel.Warning:
				toast.warning(title, options);
				return;
			case MessageLevel.Error:
				toast.error(title, options);
				return;
			case MessageLevel.Loading:
				toast.loading(title, options);
				return;
		}
	}

	success(title: string, options?: MessageToastOptions): void {
		this.show(MessageLevel.Success, title, options);
	}

	info(title: string, options?: MessageToastOptions): void {
		this.show(MessageLevel.Info, title, options);
	}

	warning(title: string, options?: MessageToastOptions): void {
		this.show(MessageLevel.Warning, title, options);
	}

	error(title: string, options?: MessageToastOptions): void {
		this.show(MessageLevel.Error, title, options);
	}

	loading(title: string, options?: MessageToastOptions): void {
		this.show(MessageLevel.Loading, title, options);
	}

	dismiss(toastId?: Parameters<typeof toast.dismiss>[0]): void {
		toast.dismiss(toastId);
	}
}

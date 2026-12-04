import { IScreens, ScreenName } from '../app/router';

/** What every routed screen gets: its parameters, which screen it is (shared components), and its visit's uid. */
export interface ScreenProps<S extends ScreenName> {
  params: IScreens[S];
  screen: S;
  uid: string;
}

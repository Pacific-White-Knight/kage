import { isBoolean, useViewState } from '../store/views';
import { IMovieCollection, IMovieCollectionItem } from '../types';
import { Carousel } from './Carousel';
import { PosterCard } from './PosterCard';

/** A library film's page, or TMDB's page for one that isn't in the library; none for this movie. */
const itemPath = (item: IMovieCollectionItem) => {
  if (item.current) return undefined;
  if (item.owned && item.id) return `/movies/${item.id}`;
  return item.tmdbId ? `/movies/tmdb/${item.tmdbId}` : undefined;
};

/**
 * Movie page: the rest of its collection in release order ("The Lord of the Rings Collection",
 * "2 of 3 in library"). Films not in the library are greyed out and open their TMDB page; a
 * remembered toggle hides them for people who'd rather not see what's missing.
 */
export const CollectionRow = ({ collection }: { collection: IMovieCollection | null }) => {
  const [showMissing, setShowMissing] = useViewState('movie.collection.missing', true, isBoolean);
  if (!collection) return null;
  const missingCount = collection.items.length - collection.ownedCount;
  const items = showMissing ? collection.items : collection.items.filter((item) => item.owned);
  if (items.length < 2) return null;
  return (
    <Carousel
      title={collection.name}
      count={`${collection.ownedCount} of ${collection.items.length} in library`}
      actions={missingCount ? (
        <button
          type="button"
          className="text-[13px] font-medium text-text-2 hover:text-text-1"
          onClick={() => setShowMissing(!showMissing)}
        >
          {showMissing ? 'Hide missing' : `Show missing (${missingCount})`}
        </button>
      ) : null}
    >
      {items.map((item) => (
        <PosterCard
          key={item.id || `tmdb-${item.tmdbId}`}
          to={itemPath(item)}
          title={item.title}
          subtitle={item.owned ? (item.year ? String(item.year) : '') : `${item.year ? `${item.year} · ` : ''}Not in library`}
          imageUrl={item.posterUrl}
          watched={item.watched}
          progress={item.progress}
          current={item.current}
          missing={!item.owned}
        />
      ))}
    </Carousel>
  );
};

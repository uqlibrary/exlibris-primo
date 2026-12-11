import {Component, ElementRef, inject} from '@angular/core';
import {currentEnvironmentId, findHostRecord, getCookieValue} from "../shared/common";

interface SearchResponse {
    facets: [{
        name: string,
        values: {
            value: string,
            count: number,
        }[],
    }] | undefined
}

@Component({
    selector: 'custom-nde-count-of-filters-custom',
    standalone: true,
    imports: [],
    templateUrl: './nde-count-of-filters-custom.component.html',
    styleUrl: './nde-count-of-filters-custom.component.scss'
})
export class NdeCountOfFiltersCustomComponent {
    private elementRef = inject(ElementRef);
    private elementRoot: HTMLElement | null = null;
    private filterResultsCountClassname = 'filter-results-count';
    private countHtml: string = `<span class="${this.filterResultsCountClassname} ng-star-inserted">(RECORD_COUNT)</span>`;

    ngOnInit(): void {
        this.elementRoot = findHostRecord(this.elementRef, 'nde-search-filters-side-nav');

        // get all entries that are missing the count display and include the amount in the aria label
        // it does appear that there are no longer any entries with aria label with the count (that don't already display them) :(
        const lines = this.elementRoot?.querySelectorAll(`nde-filters-value label.mdc-label:has(button.facet-name):not(:has(button.facet-name + span.${this.filterResultsCountClassname}))`);
        lines?.forEach(line => {
            const button = line?.querySelector('button');
            const existingCountElement = button?.querySelector(`.${this.filterResultsCountClassname}`);
            if (!!existingCountElement) {
                return;
            }
            const label = button?.getAttribute('aria-label');
            if (label?.endsWith('search results')) {
                const recordCount = label // similar, but not identical code below in addCountsFromApi
                    ?.replace(/[^\d,]/g, '') // remove non-numeric values
                    ?.trim() || '';
                const newHtml = this.countHtml.replace('RECORD_COUNT', this.numberWithCommas(recordCount));

                const htmlTemplate = document.createElement('template');
                htmlTemplate.innerHTML = newHtml;
                !!htmlTemplate && button?.after(htmlTemplate.content.cloneNode(true));
                // we could do all this in the primo search api code below, but it is very slow and this is fast, so get the same data quicker where possible
            }
        })

        this.addCountsFromApi();
    }

    async fetchAPI(urlParamString: string, headers: object = {}): Promise<any> {
        console.log('### NdeCountOfFiltersCustomComponent fetching');
        /* istanbul ignore next */
        let apiLibraryPrefix = 'https://api.library.uq.edu.au/$ENV$/alma/search';
        const apiLibraryPrefixProduction = apiLibraryPrefix.replace('$ENV$', 'v1');
        const apiLibraryPrefixStaging = apiLibraryPrefix.replace('$ENV$', 'staging');
        const apiPrimoDirectPrefix = 'https://api-ap.hosted.exlibrisgroup.com/primo/v1/search';
        const productionFEDomain = "search.library.uq.edu.au";
        const sandboxFEDomain = ".primo.exlibrisgroup.com";
        const testCookie = getCookieValue('COUNT_TEST');
        // standard arrangement: prod-* (except appdev)) calls prod. All Sandbox calls staging. prod-appdev calls staging
        let apiPrefix = null;
        let apiSuffix = '';
        if (window.location.hostname === productionFEDomain) {
            if (currentEnvironmentId() === '61UQ_INST:61UQ_APPDEV') { // prod-appdev env
                apiPrefix = apiLibraryPrefixStaging;
            } else {
                apiPrefix = apiLibraryPrefixProduction;
            }
        } else if (window.location.hostname === 'localhost') { // nde development environment
            const urlParams = new URLSearchParams(window.location.search);
            if (!!testCookie) {
                apiPrefix = apiPrimoDirectPrefix;
                apiSuffix = '&apikey=' + testCookie;
            } else if (urlParams.has('directapikey')) {
                // retain the option to call the api directly
                const apiKey = urlParams.get('directapikey');
                apiPrefix = apiPrimoDirectPrefix;
                apiSuffix = '&apikey=' + apiKey;
            } else {
                apiPrefix = apiLibraryPrefixStaging; // must use non-cors browser for it to work
            }
        } else if (window.location.hostname.endsWith(sandboxFEDomain) && !!testCookie) {
            // on sandbox, if the user has set the test cookie, then use it for the api value
            apiPrefix = apiPrimoDirectPrefix;
            apiSuffix = '&apikey=' + testCookie;
        } else { // sandbox & prod-nonprod envs
            apiPrefix = apiLibraryPrefixStaging;
        }

        const finalUrl = apiPrefix + '?' + urlParamString + apiSuffix;
        let response;
        try {
            response = await fetch(finalUrl, {
                headers: {
                    'Content-Type': 'application/json',
                    ...headers,
                },
            });
        } catch (e) {
            console.log('[NCFC03]', 'fail: ', finalUrl, e);
        }

        if (!response?.ok) {
            let message = 'An error has occurred: ';
            message += !!response ? `${response?.status} ${response?.statusText}` : 'unknown';
            window.location.hostname === 'localhost' && console.log('[NCFC02]: ' + message);
            throw new Error(`An error has occured: ${message}`);
        }
        return await response?.json();
    }

    /*
     * in the filter sidebar, there are various groups that show counts for each filter type
     * this is a useful indicator to users of what size data that filter would return
     * on some of them ("Show only", "New records") the count is not provided - but the Primo Search api provides, so here we call it
     * refs:
     * API key management: https://developers.exlibrisgroup.com/manage/keys/
     * swagger doc: https://developers.exlibrisgroup.com/console/?url=/wp-content/uploads/primo/openapi/primoSearch.json (needs to be logged in)
     * console: https://developers.exlibrisgroup.com/console/?url=/wp-content/uploads/primo/openapi/primoSearch.json#//get%2Fprimo%2Fv1%2Fsearch
     * api doc: https://developers.exlibrisgroup.com/alma/apis/
     * general: https://developers.exlibrisgroup.com/primo/apis/
     * api response sample json: https://developers.exlibrisgroup.com/wp-content/uploads/primo/openapi/primoSearch.json
     */
    async addCountsFromApi() {
        const sidebarGroupIds = ['tlevel', 'newrecords']; // the sidebar groups that need counts updated
        const params = this.getApiParams();
        await this.fetchAPI(params, {}) // the api only returns sidebar items we want to update, not all the sidebar items
            .then((response: SearchResponse) => {
                sidebarGroupIds.forEach(sectionId => {
                    response?.facets?.find((f: { name: string; }) => f.name === sectionId)?.values?.forEach((record: {
                        value: any;
                        count: { toString: () => string; };
                    }) => {
                        const label = record?.value;
                        if (!label) {
                            return;
                        }
                        const button = document.querySelector(`nde-search-filters-side-nav [data-qa="${sectionId}.${label}"]`)
                        const existingCountElement = button?.querySelector(`.${this.filterResultsCountClassname}`);
                        if (!!existingCountElement) {
                            // the count must exist from a previous search - clear it
                            existingCountElement.remove();
                        }
                        const recordCount = record?.count // similar, but not identical code above in ngOnInit
                            ?.toString()
                            ?.replace(/[^\d,]/g, '') // remove non-numeric values, generally commas
                            ?.trim() || '';

                        if (!!recordCount) {
                            const newHtml = this.countHtml.replace('RECORD_COUNT', this.numberWithCommas(recordCount));

                            // find the page element to insert the count into
                            const htmlTemplate = document.createElement('template');
                            htmlTemplate.innerHTML = newHtml;
                            !!htmlTemplate && button?.after(htmlTemplate.content.cloneNode(true));
                        }
                    });
                })
            })
            .catch((error) => {
                console.log('[NCFC01] error loading primo search api ', error);
            });
    }

    private getApiParams = () => {
        let paramString = 'vid=' + currentEnvironmentId() + '&inst=61UQ_INST'; // required parameters

        const urlParams = new URLSearchParams(location.search);

        let multiIncludeFacets: string[] = [];
        let multiExcludeFacets: string[] = [];
        urlParams?.forEach((value, key) => {
            if (key === 'mfacet' || key === 'facet') {
                if (value?.includes(',include,')) {
                    const newIncludeFacet = 'facet_' + value
                        .replaceAll(',', '%2C');
                    multiIncludeFacets.push(newIncludeFacet);
                }
                if (value?.includes(',exclude,')) {
                    const newExcludeFacet = 'facet_' + value
                        ?.replace('exclude', 'exact')
                        .replaceAll(',', '%2C');
                    multiExcludeFacets.push(newExcludeFacet);
                }
            }
        });
        if (multiIncludeFacets.length === 1) {
            paramString += `&qInclude=${(multiIncludeFacets.pop())}`;
        } else if (multiIncludeFacets.length > 0) {
            paramString += `&multiFacets=${multiIncludeFacets.join('%7C%2C%7C')}`;
        }
        if (multiExcludeFacets.length === 1) {
            paramString += `&qExclude=${(multiExcludeFacets.pop())}`;
        } else if (multiExcludeFacets.length > 0) {
            paramString += `&qExclude=${multiExcludeFacets.join('%7C%2C%7C')}`;
        }

        if (urlParams.has('query')) {
            let searchTerm = urlParams.get('query');
            if (!searchTerm?.includes(',')) {
                searchTerm = `any,contains,${searchTerm}`
            }
            paramString += `&q=${searchTerm}`; // required parameter
        }

        const apiKeys = {
            // format - api key: FE url key
            // eg "when we find 'searchInFulltext' in the current url, we should send that value as 'searchInFulltextUserSelection' to the api"
            "offset": "offset",
            "tab": "tab",  // required parameter
            "scope": "search_scope", // required parameter
            "pcAvailability": "pcAvailability",
            "searchInFulltextUserSelection": "searchInFulltext",
        }
        for (let [apiKey, FEkey] of Object.entries(apiKeys)) {
            if (urlParams.has(FEkey)) {
                paramString += `&${apiKey}=${urlParams.get(FEkey)}`;
            }
        }

        return paramString;
    }

    // Source - https://stackoverflow.com/a/2901298
    // Posted by Elias Zamaria, modified by community. See post 'Timeline' for change history
    // Retrieved 2026-06-09, License - CC BY-SA 4.0
    private numberWithCommas = (x:string): string => {
        return x.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }
}
